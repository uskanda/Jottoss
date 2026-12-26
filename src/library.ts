// メディア（画像と動画）とブックマーク（Web ページ）の保存。決まりは plans/media-bookmarks/decisions.md にある。
// 取り込みのプログラムがメモの URL から作り、本人は PWA の一覧で見て、直す。
// メモと同じく、読んでから書き込みを1つの batch にまとめる。利用者は1人なので、間に別の書き込みが割り込むことは考えない。

import { serveFile, storeStream } from "./files";
import type { BookmarkDto, LibrarySort, MediaDto, MediaKind, ThumbnailDto } from "./library-contract";
import { TOMBSTONE_DAYS, getAttachment, type Stores } from "./memos";
import { addTagStatements, removeTagStatements, retagStatements, sweepStatement, tagsColumn, type TagSource } from "./tags";

type Value = string | number | null;

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/** 実体の届かないメディアを残す長さ。途中で止まった取り込みは、この間なら同じ id で続けられる。 */
const PENDING_MS = 24 * HOUR_MS;

export type LibraryError = { error: string; status: 400 | 404 | 409 };

// --- 2つの種類に共通の形 ---

type Row = {
  id: string;
  title: string;
  note: string;
  source_memo_id: string | null;
  thumb_mime_type: string | null;
  thumb_size_bytes: number | null;
  created_at: number;
  updated_at: number;
  tags: string;
  llm_tags: string;
};

type MediaRow = Row & {
  source_url: string | null;
  page_url: string | null;
  mime_type: string | null;
  file_name: string | null;
  size_bytes: number | null;
};

type BookmarkRow = Row & { url: string; summary: string };

/** メディアかブックマークか。表の名前、応答の名前、行から応答への変換を持つ。 */
export type Kind<T, R extends Row = Row> = {
  name: "media" | "bookmark";
  /** 失敗の文に使う呼び名。 */
  label: string;
  /** 同じものを1件だけにする URL の列。 */
  urlColumn: string;
  toDto: (row: R) => T;
};

const thumbnail = (row: Row): ThumbnailDto | null =>
  row.thumb_mime_type === null ? null : { mimeType: row.thumb_mime_type, sizeBytes: row.thumb_size_bytes ?? 0 };

const names = (json: string) => JSON.parse(json) as string[];

export const isMediaType = (mimeType: string) => mimeType.startsWith("image/") || mimeType.startsWith("video/");
const kindOf = (mimeType: string): MediaKind => (mimeType.startsWith("video/") ? "video" : "image");

export const MEDIA: Kind<MediaDto, MediaRow> = {
  name: "media",
  label: "メディア",
  urlColumn: "source_url",
  toDto: (row) => ({
    id: row.id,
    file:
      row.mime_type === null
        ? null
        : { kind: kindOf(row.mime_type), mimeType: row.mime_type, fileName: row.file_name ?? row.id, sizeBytes: row.size_bytes ?? 0 },
    thumbnail: thumbnail(row),
    sourceUrl: row.source_url,
    pageUrl: row.page_url,
    title: row.title,
    note: row.note,
    tags: names(row.tags),
    llmTags: names(row.llm_tags),
    sourceMemoId: row.source_memo_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }),
};

export const BOOKMARK: Kind<BookmarkDto, BookmarkRow> = {
  name: "bookmark",
  label: "ブックマーク",
  urlColumn: "url",
  toDto: (row) => ({
    id: row.id,
    url: row.url,
    title: row.title,
    summary: row.summary,
    note: row.note,
    thumbnail: thumbnail(row),
    tags: names(row.tags),
    llmTags: names(row.llm_tags),
    sourceMemoId: row.source_memo_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }),
};

/** 実体とサムネイルを置く R2 の名前。メモの添付は `<添付の id>` に置くので、重ならない。 */
const fileKey = (id: string) => `media/${id}`;
const thumbnailKey = (kind: Kind<unknown, never>, id: string) => `${kind.name}-thumb/${id}`;

const select = (kind: Kind<unknown, never>) =>
  `SELECT ${kind.name}.*, ${tagsColumn(kind.name)} AS tags, ${tagsColumn(kind.name, "confirmed", "llm")} AS llm_tags FROM ${kind.name}`;

const notFound = (kind: Kind<unknown, never>): LibraryError => ({ error: `${kind.label}がない`, status: 404 });

// --- 読み出し ---

export async function getItem<T, R extends Row>(db: D1Database, kind: Kind<T, R>, id: string): Promise<T | null> {
  const row = await db.prepare(`${select(kind)} WHERE id = ?`).bind(id).first<R>();
  return row && kind.toDto(row);
}

async function findByUrl<T, R extends Row>(db: D1Database, kind: Kind<T, R>, url: string): Promise<{ id: string; item: T } | null> {
  const row = await db.prepare(`${select(kind)} WHERE ${kind.urlColumn} = ?`).bind(url).first<R>();
  return row && { id: row.id, item: kind.toDto(row) };
}

/** 一覧の続きを読む位置。直前に返した最後の1件の日時と id である。タイトルの順では、そのタイトルも持つ。 */
export type Cursor = { createdAt: number; id: string; title: string | null };

/** 新しい順の位置は `<日時>:<id>` で、ほかの並びは頭に並びの名前を付ける。タイトルの順は、後ろにタイトルを付ける。 */
function encodeCursor(sort: LibrarySort, row: Row): string {
  const position = `${row.created_at}:${row.id}`;
  if (sort === "newest") return position;
  return sort === "title" ? `title:${position}:${row.title}` : `${sort}:${position}`;
}

/** 別の並びの位置から続きを読むと、飛ばしたり重ねたりする。その並びの位置でなければ null を返す。 */
export function parseCursor(value: string, sort: LibrarySort): Cursor | null {
  const prefix = sort === "newest" ? "" : `${sort}:`;
  if (!value.startsWith(prefix)) return null;
  const match = /^(\d{1,16}):([A-Za-z0-9_-]{1,64})(?::([\s\S]*))?$/.exec(value.slice(prefix.length));
  if (!match) return null;
  const title = match[3] ?? null;
  if ((title !== null) !== (sort === "title")) return null;
  return { createdAt: Number(match[1]), id: match[2]!, title };
}

type Page = { limit: number; sort: LibrarySort; cursor: Cursor | null };

/** 並びの順。どれも最後は id で決めるので、続きを読むときに飛ばさず重ねない。 */
const ORDER: Record<LibrarySort, string> = {
  newest: "created_at DESC, id DESC",
  oldest: "created_at ASC, id ASC",
  // タイトルの無いものは最後に置く。同じタイトルのものと、タイトルの無いものは、新しい順に並べる。
  title: "(title = '') ASC, title COLLATE NOCASE ASC, created_at DESC, id DESC",
};

/** 位置より後ろに並ぶ行の条件。ORDER と同じ順で比べる。 */
function after(sort: LibrarySort, cursor: Cursor): { condition: string; values: Value[] } {
  const position = [cursor.createdAt, cursor.createdAt, cursor.id];
  if (sort === "oldest") return { condition: "(created_at > ? OR (created_at = ? AND id > ?))", values: position };
  const older = "(created_at < ? OR (created_at = ? AND id < ?))";
  if (sort === "newest") return { condition: older, values: position };
  // タイトルの無いものの後ろには、タイトルの無いものしか並ばない。
  if (!cursor.title) return { condition: `(title = '' AND ${older})`, values: position };
  return {
    condition: `(title = '' OR title COLLATE NOCASE > ? OR (title COLLATE NOCASE = ? AND ${older}))`,
    values: [cursor.title, cursor.title, ...position],
  };
}

/** 選んだ並びで返す。 */
async function listItems<T, R extends Row>(
  db: D1Database,
  kind: Kind<T, R>,
  where: string[],
  args: Value[],
  page: Page,
): Promise<{ items: T[]; nextCursor: string | null }> {
  const conditions = [...where];
  const values = [...args];
  if (page.cursor) {
    const rest = after(page.sort, page.cursor);
    conditions.push(rest.condition);
    values.push(...rest.values);
  }
  const filter = conditions.length > 0 ? ` WHERE ${conditions.join(" AND ")}` : "";
  // 続きがあるかを知るために、1件多く読む。
  const { results } = await db
    .prepare(`${select(kind)}${filter} ORDER BY ${ORDER[page.sort]} LIMIT ?`)
    .bind(...values, page.limit + 1)
    .all<R>();
  const rows = results.slice(0, page.limit);
  const last = rows.at(-1);
  return {
    items: rows.map(kind.toDto),
    nextCursor: results.length > page.limit && last ? encodeCursor(page.sort, last) : null,
  };
}

/** 語の部分一致。英字の大小は区別しない。 */
function matches(columns: string[], q: string, where: string[], args: Value[]): void {
  where.push(`(${columns.map((column) => `instr(lower(coalesce(${column}, '')), lower(?)) > 0`).join(" OR ")})`);
  args.push(...columns.map(() => q));
}

function tagged(kind: Kind<unknown, never>, tag: string, where: string[], args: Value[]): void {
  where.push(
    `EXISTS (SELECT 1 FROM ${kind.name}_tag l JOIN tag ON tag.id = l.tag_id
     WHERE l.${kind.name}_id = ${kind.name}.id AND l.state = 'confirmed' AND tag.name = ?)`,
  );
  args.push(tag);
}

export type MediaQuery = Page & {
  q: string | null;
  tag: string | null;
  kind: MediaKind | null;
  sourceUrl: string | null;
  memoId: string | null;
};

/** 実体の届いているメディアを返す。届いていないものは、取り込みの途中なので見せない。 */
export function listMedia(db: D1Database, query: MediaQuery) {
  const where = ["mime_type IS NOT NULL"];
  const args: Value[] = [];
  if (query.q) matches(["title", "note", "source_url", "page_url"], query.q, where, args);
  if (query.tag) tagged(MEDIA, query.tag, where, args);
  if (query.kind) where.push(`mime_type ${query.kind === "video" ? "LIKE" : "NOT LIKE"} 'video/%'`);
  if (query.sourceUrl) {
    where.push("source_url = ?");
    args.push(query.sourceUrl);
  }
  if (query.memoId) {
    where.push("source_memo_id = ?");
    args.push(query.memoId);
  }
  return listItems(db, MEDIA, where, args, query);
}

export type BookmarkQuery = Page & { q: string | null; tag: string | null; url: string | null; memoId: string | null };

export function listBookmarks(db: D1Database, query: BookmarkQuery) {
  const where: string[] = [];
  const args: Value[] = [];
  if (query.q) matches(["title", "summary", "note", "url"], query.q, where, args);
  if (query.tag) tagged(BOOKMARK, query.tag, where, args);
  if (query.url) {
    where.push("url = ?");
    args.push(query.url);
  }
  if (query.memoId) {
    where.push("source_memo_id = ?");
    args.push(query.memoId);
  }
  return listItems(db, BOOKMARK, where, args, query);
}

export type MemoCounts = { mediaCounts: Record<string, number>; bookmarkCounts: Record<string, number> };

/** メモの id から、そのメモで作ったメディア（実体の届いたもの）とブックマークの数を引く表。0件のメモは載せない。 */
export async function countsFromMemos(db: D1Database, memoIds: string[]): Promise<MemoCounts> {
  if (memoIds.length === 0) return { mediaCounts: {}, bookmarkCounts: {} };
  // 引数の数の上限に掛からないよう、id の一覧は JSON の1つの値で渡す。
  const ids = JSON.stringify(memoIds);
  const count = (table: string, extra = "") =>
    db
      .prepare(
        `SELECT source_memo_id AS memo_id, count(*) AS n FROM ${table}
         WHERE source_memo_id IN (SELECT value FROM json_each(?))${extra} GROUP BY source_memo_id`,
      )
      .bind(ids);
  const [media, bookmarks] = await db.batch<{ memo_id: string; n: number }>([count("media", " AND mime_type IS NOT NULL"), count("bookmark")]);
  const table = (rows: { memo_id: string; n: number }[]) => Object.fromEntries(rows.map((row) => [row.memo_id, row.n]));
  return { mediaCounts: table(media!.results), bookmarkCounts: table(bookmarks!.results) };
}

// --- 作る ---

type NewItem = {
  id: string;
  title: string;
  note: string;
  tags: string[];
  tagSource: TagSource;
  sourceMemoId: string | null;
  /** 一覧の並びに使う日時。null なら今の時刻。 */
  createdAt: number | null;
};

export type NewMedia = NewItem & { sourceUrl: string | null; pageUrl: string | null };
export type NewBookmark = NewItem & { url: string; summary: string };

/**
 * 作る前に確かめる。同じ id か同じ URL のものがあれば、それを返す。本人が消した id なら 404 にする。
 * 取り込みは同じメモを何度も処理しうるので、送り直しでは何も書き換えない。
 */
async function existing<T, R extends Row>(
  db: D1Database,
  kind: Kind<T, R>,
  input: NewItem,
  url: string | null,
): Promise<{ found: T } | LibraryError | null> {
  const sent = await getItem(db, kind, input.id);
  if (sent) return { found: sent };
  const deleted = await db.prepare("SELECT 1 FROM library_tombstone WHERE kind = ? AND id = ?").bind(kind.name, input.id).first();
  if (deleted) return { error: `その id の${kind.label}は消してある`, status: 404 };
  const same = url ? await findByUrl(db, kind, url) : null;
  if (same) return { found: same.item };
  if (input.sourceMemoId) {
    const memo = await db.prepare("SELECT 1 FROM memo WHERE id = ? AND deleted_at IS NULL").bind(input.sourceMemoId).first();
    if (!memo) return { error: "sourceMemoId のメモがない", status: 400 };
  }
  return null;
}

/** 未来の日時は今の時刻に直す。一覧の先頭に居座らせないためである。 */
const createdAt = (input: NewItem, now: number) => Math.min(input.createdAt ?? now, now);

const newTags = (db: D1Database, kind: Kind<unknown, never>, input: NewItem, now: number) =>
  input.tags.length > 0 ? addTagStatements(db, kind.name, input.id, input.tags, new Date(now), input.tagSource) : [];

/** メディアを作る。実体はこの後に届く。 */
export async function createMedia(db: D1Database, input: NewMedia, now: number): Promise<{ media: MediaDto; created: boolean } | LibraryError> {
  const before = await existing(db, MEDIA, input, input.sourceUrl);
  if (before) return "error" in before ? before : { media: before.found, created: false };
  await db.batch([
    db
      .prepare(
        `INSERT INTO media (id, source_url, page_url, title, note, source_memo_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(input.id, input.sourceUrl, input.pageUrl, input.title, input.note, input.sourceMemoId, createdAt(input, now), now),
    ...newTags(db, MEDIA, input, now),
  ]);
  return { media: (await getItem(db, MEDIA, input.id))!, created: true };
}

export async function createBookmark(
  db: D1Database,
  input: NewBookmark,
  now: number,
): Promise<{ bookmark: BookmarkDto; created: boolean } | LibraryError> {
  const before = await existing(db, BOOKMARK, input, input.url);
  if (before) return "error" in before ? before : { bookmark: before.found, created: false };
  await db.batch([
    db
      .prepare(
        `INSERT INTO bookmark (id, url, title, summary, note, source_memo_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(input.id, input.url, input.title, input.summary, input.note, input.sourceMemoId, createdAt(input, now), now),
    ...newTags(db, BOOKMARK, input, now),
  ]);
  return { bookmark: (await getItem(db, BOOKMARK, input.id))!, created: true };
}

// --- 直す ---

/** 送った項目だけを持つ。列の名前から新しい値を引く。`tags` は付け直し。 */
export type Edit = { columns: Record<string, Value>; tags?: string[] };

/** 項目とタグを直す。URL がほかのものと同じになるときは断る。 */
export async function editItem<T, R extends Row>(db: D1Database, kind: Kind<T, R>, id: string, change: Edit, now: number): Promise<T | LibraryError> {
  if (!(await getItem(db, kind, id))) return notFound(kind);
  const url = change.columns[kind.urlColumn];
  if (typeof url === "string") {
    const same = await findByUrl(db, kind, url);
    if (same && same.id !== id) return { error: `同じ URL の${kind.label}がすでにある`, status: 409 };
  }
  const columns = Object.keys(change.columns);
  await db.batch([
    db
      .prepare(`UPDATE ${kind.name} SET ${columns.map((column) => `${column} = ?, `).join("")}updated_at = ? WHERE id = ?`)
      .bind(...columns.map((column) => change.columns[column]!), now, id),
    ...(change.tags ? retagStatements(db, kind.name, id, change.tags, new Date(now)) : []),
  ]);
  return (await getItem(db, kind, id))!;
}

export type TagChange = { add: string[]; remove: string[]; source: TagSource };

/** タグを足すだけ・外すだけの変更。取り込みが、本人の付けたタグを知らずに LLM のタグを付け直すために使う。 */
export async function tagItem<T, R extends Row>(db: D1Database, kind: Kind<T, R>, id: string, change: TagChange, now: number): Promise<T | LibraryError> {
  if (!(await getItem(db, kind, id))) return notFound(kind);
  await db.batch([
    ...removeTagStatements(db, kind.name, id, change.remove),
    ...addTagStatements(db, kind.name, id, change.add, new Date(now), change.source),
    touch(db, kind, id, now),
  ]);
  return (await getItem(db, kind, id))!;
}

const touch = (db: D1Database, kind: Kind<unknown, never>, id: string, now: number) =>
  db.prepare(`UPDATE ${kind.name} SET updated_at = ? WHERE id = ?`).bind(now, id);

// --- 消す ---

/**
 * 行、タグ、実体、サムネイルを消す。元に戻せない。
 * 消した id は印を残し、取り込みをやり直しても同じ id では作り直せないようにする。
 */
export async function deleteItem<T, R extends Row>(
  { db, files }: Stores,
  kind: Kind<T, R>,
  id: string,
  now: number,
): Promise<{ deleted: true } | LibraryError> {
  if (!(await getItem(db, kind, id))) return notFound(kind);
  await db.batch([
    db.prepare(`DELETE FROM ${kind.name}_tag WHERE ${kind.name}_id = ?`).bind(id),
    db.prepare(`DELETE FROM ${kind.name} WHERE id = ?`).bind(id),
    db.prepare("INSERT OR REPLACE INTO library_tombstone (kind, id, deleted_at) VALUES (?, ?, ?)").bind(kind.name, id, now),
    sweepStatement(db),
  ]);
  const keys = [thumbnailKey(kind, id)];
  if (kind.name === "media") keys.push(fileKey(id));
  await files.delete(keys);
  return { deleted: true };
}

// --- 実体とサムネイル ---

/** 要求の本体。長さは `content-length` で名乗ったもの。 */
export type Upload = { body: ReadableStream<Uint8Array>; length: number; mimeType: string };

const LENGTH_MISMATCH: LibraryError = { error: "本体の長さが content-length と違う", status: 400 };

/** メディアの実体を置く。すでにあれば置き換える。 */
export async function putMediaFile({ db, files }: Stores, id: string, upload: Upload, fileName: string, now: number): Promise<MediaDto | LibraryError> {
  if (!(await getItem(db, MEDIA, id))) return notFound(MEDIA);
  if (!(await storeStream(files, fileKey(id), upload.body, upload.length, upload.mimeType))) return LENGTH_MISMATCH;
  return setMediaFile(db, id, upload.mimeType, fileName, upload.length, now);
}

/**
 * メモの添付を写して、メディアの実体にする。
 * R2 の同じファイルを指さずに別の写しを持つので、後で添付を外しても、メモを消しても、メディアの実体は残る。
 */
export async function copyAttachmentToMedia(stores: Stores, id: string, attachmentId: string, now: number): Promise<MediaDto | LibraryError> {
  if (!(await getItem(stores.db, MEDIA, id))) return notFound(MEDIA);
  const attachment = await getAttachment(stores, attachmentId);
  if (!attachment) return { error: "添付がないか、実体がサーバーにない", status: 404 };
  const { mimeType, fileName, sizeBytes } = attachment.row;
  if (!isMediaType(mimeType)) {
    await attachment.body.cancel();
    return { error: "画像か動画の添付だけを写せる", status: 400 };
  }
  await stores.files.put(fileKey(id), attachment.body.pipeThrough(new FixedLengthStream(sizeBytes)), { httpMetadata: { contentType: mimeType } });
  return setMediaFile(stores.db, id, mimeType, fileName, sizeBytes, now);
}

async function setMediaFile(db: D1Database, id: string, mimeType: string, fileName: string, sizeBytes: number, now: number): Promise<MediaDto | LibraryError> {
  await db
    .prepare("UPDATE media SET mime_type = ?, file_name = ?, size_bytes = ?, updated_at = ? WHERE id = ?")
    .bind(mimeType, fileName, sizeBytes, now, id)
    .run();
  return (await getItem(db, MEDIA, id)) ?? notFound(MEDIA);
}

export async function serveMediaFile({ db, files }: Stores, id: string, request: Request): Promise<Response | null> {
  const media = await getItem(db, MEDIA, id);
  if (!media?.file) return null;
  return serveFile(files, fileKey(id), request, media.file);
}

export async function putThumbnail<T, R extends Row>({ db, files }: Stores, kind: Kind<T, R>, id: string, upload: Upload, now: number): Promise<T | LibraryError> {
  if (!(await getItem(db, kind, id))) return notFound(kind);
  if (!(await storeStream(files, thumbnailKey(kind, id), upload.body, upload.length, upload.mimeType))) return LENGTH_MISMATCH;
  return setThumbnail(db, kind, id, upload.mimeType, upload.length, now);
}

export async function removeThumbnail<T, R extends Row>({ db, files }: Stores, kind: Kind<T, R>, id: string, now: number): Promise<T | LibraryError> {
  if (!(await getItem(db, kind, id))) return notFound(kind);
  const item = await setThumbnail(db, kind, id, null, null, now);
  await files.delete(thumbnailKey(kind, id));
  return item;
}

async function setThumbnail<T, R extends Row>(
  db: D1Database,
  kind: Kind<T, R>,
  id: string,
  mimeType: string | null,
  sizeBytes: number | null,
  now: number,
): Promise<T | LibraryError> {
  await db
    .prepare(`UPDATE ${kind.name} SET thumb_mime_type = ?, thumb_size_bytes = ?, updated_at = ? WHERE id = ?`)
    .bind(mimeType, sizeBytes, now, id)
    .run();
  return (await getItem(db, kind, id)) ?? notFound(kind);
}

export async function serveThumbnail<R extends Row>({ db, files }: Stores, kind: Kind<{ thumbnail: ThumbnailDto | null }, R>, id: string, request: Request) {
  const item = await getItem(db, kind, id);
  if (!item?.thumbnail) return null;
  return serveFile(files, thumbnailKey(kind, id), request, item.thumbnail);
}

// --- 掃除 ---

/** 毎日の Cron で呼ぶ。実体の届かないまま24時間たったメディアと、90日を過ぎた消した印を消す。 */
export async function purgeLibrary({ db, files }: Stores, now: number): Promise<void> {
  // 作るときに渡した日時（created_at）は過去のことがあるので、サーバーが最後に書いた日時で数える。
  const stale = "mime_type IS NULL AND updated_at < ?";
  const before = now - PENDING_MS;
  const thumbnails = await db.prepare(`SELECT id FROM media WHERE ${stale} AND thumb_mime_type IS NOT NULL`).bind(before).all<{ id: string }>();
  await db.batch([
    db.prepare(`DELETE FROM media_tag WHERE media_id IN (SELECT id FROM media WHERE ${stale})`).bind(before),
    db.prepare(`DELETE FROM media WHERE ${stale}`).bind(before),
    sweepStatement(db),
    db.prepare("DELETE FROM library_tombstone WHERE deleted_at < ?").bind(now - TOMBSTONE_DAYS * DAY_MS),
  ]);
  const keys = thumbnails.results.map((row) => thumbnailKey(MEDIA, row.id));
  // R2 は1回に1000個まで消せる。
  for (let i = 0; i < keys.length; i += 1000) await files.delete(keys.slice(i, i + 1000));
}
