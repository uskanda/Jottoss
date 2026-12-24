// メモ（Inbox）の保存と、端末・Web・Claude からの変更の受け入れ。
// Quik の server/src/memos.ts を D1 と R2 に移したもの。決まりは plans/phase3-memos/decisions.md にある。
// D1 は要求をまたぐトランザクションを持たないので、読んでから書き込みを1つの batch にまとめる。
// 利用者は1人で、端末の同期は1件ずつ送るので、読みと書きの間に別の書き込みが割り込むことは考えない。

import { addTagStatements, removeTagStatements, retagStatements, sweepStatement } from "./tags";
import {
  MAX_ATTACHMENT_BYTES,
  type AttachmentDto,
  type DeliveryStatus,
  type EntryPoint,
  type MemoDto,
  type MemoView,
} from "./memo-contract";

/** 削除の印を残す期間。端末がこれより長く同期しないと、削除が端末に届かない。 */
export const TOMBSTONE_DAYS = 90;

/** 一覧と検索で返す件数の既定と上限。メモは消さずに溜まるので、全件は返さない。 */
export const DEFAULT_LIMIT = 50;
export const MAX_LIMIT = 200;

type MemoRow = {
  id: string;
  body: string;
  created_at: number;
  updated_at: number;
  entry_point: string;
  source_app: string | null;
  evaluated: number;
  archived_at: number | null;
  deleted_at: number | null;
  rev: number;
};

type TagRow = { memo_id: string; name: string };
type AttachmentRow = { id: string; memo_id: string; mime_type: string; file_name: string; size_bytes: number; stored: number };
type DeliveryRow = {
  id: string;
  memo_id: string;
  destination_name: string;
  status: DeliveryStatus;
  last_error: string | null;
  sent_at: number | null;
  origin: "DEVICE" | "SERVER";
};

/** メモの表と、添付の実体の置き場所。 */
export type Stores = { db: D1Database; files: R2Bucket };

type Value = string | number | null;

/** 書き込みの batch の中で、直前に進めた変更の番号を指す。 */
const REV = "(SELECT value FROM memo_counter WHERE name = 'rev')";

const bumpRev = (db: D1Database) => db.prepare("UPDATE memo_counter SET value = value + 1 WHERE name = 'rev'");

/** 動画は、端末が X のポストから取り込む MP4 だけを受ける。断ると、端末の同期がそのメモで止まり続ける。 */
export function isSupportedMimeType(mimeType: string): boolean {
  return mimeType.startsWith("image/") || mimeType === "application/pdf" || mimeType === "video/mp4";
}

/**
 * 送信済みか、端末の送信待ちを持つメモは、どこからも編集も削除もできない。
 * サーバーの送信待ちは、送るときにメモを読むので、メモを止めない。
 */
export function isLocked(memo: MemoDto): boolean {
  return memo.deliveries.some((d) => d.status === "SENT" || (d.status === "PENDING" && d.origin !== "SERVER"));
}

// --- 読み出し ---

/** `where` は memo の表への条件。添付と送信も同じ条件で引く。 */
async function selectMemos(db: D1Database, where: string, order: string, args: Value[] = []): Promise<MemoDto[]> {
  const inMemos = `memo_id IN (SELECT id FROM memo WHERE ${where})`;
  const [memos, attachments, deliveries, tags] = await db.batch<MemoRow | AttachmentRow | DeliveryRow | TagRow>([
    db.prepare(`SELECT * FROM memo WHERE ${where} ORDER BY ${order}`).bind(...args),
    db.prepare(`SELECT * FROM memo_attachment WHERE ${inMemos} ORDER BY rowid`).bind(...args),
    db.prepare(`SELECT * FROM memo_delivery WHERE ${inMemos} ORDER BY rowid`).bind(...args),
    db
      .prepare(
        `SELECT l.memo_id, tag.name FROM memo_tag l JOIN tag ON tag.id = l.tag_id
         WHERE l.state = 'confirmed' AND l.${inMemos} ORDER BY tag.name`,
      )
      .bind(...args),
  ]);
  const attachmentRows = attachments!.results as AttachmentRow[];
  const deliveryRows = deliveries!.results as DeliveryRow[];
  const tagRows = tags!.results as TagRow[];
  return (memos!.results as MemoRow[]).map((row) => ({
    id: row.id,
    body: row.body,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    entryPoint: row.entry_point,
    sourceApp: row.source_app,
    evaluated: row.evaluated === 1,
    archivedAt: row.archived_at,
    deletedAt: row.deleted_at,
    attachments: attachmentRows
      .filter((a) => a.memo_id === row.id)
      .map((a) => ({ id: a.id, mimeType: a.mime_type, fileName: a.file_name, sizeBytes: a.size_bytes, stored: a.stored === 1 })),
    deliveries: deliveryRows
      .filter((d) => d.memo_id === row.id)
      .map((d) => ({
        id: d.id,
        destinationName: d.destination_name,
        status: d.status,
        lastError: d.last_error,
        sentAt: d.sent_at,
        origin: d.origin,
      })),
    tags: tagRows.filter((t) => t.memo_id === row.id).map((t) => t.name),
  }));
}

export type MemoQuery = {
  view: MemoView | "all";
  q: string | null;
  /** このタグが付いたものだけ。 */
  tag: string | null;
  /** このタグが付いていないものだけ。 */
  excludeTag: string | null;
  limit: number;
};

const HAS_TAG = `EXISTS (SELECT 1 FROM memo_tag l JOIN tag ON tag.id = l.tag_id
  WHERE l.memo_id = memo.id AND l.state = 'confirmed' AND tag.name = ?)`;

/**
 * 削除していないメモを新しい順に返す。inbox はアーカイブしていないもの、archive はアーカイブしたもの、all は両方。
 * q は本文の部分一致で、英字の大小は区別しない。tag と excludeTag はタグの名前で絞る。
 */
export function listMemos(db: D1Database, query: MemoQuery): Promise<MemoDto[]> {
  const where = ["deleted_at IS NULL"];
  const args: Value[] = [];
  if (query.view === "inbox") where.push("archived_at IS NULL");
  if (query.view === "archive") where.push("archived_at IS NOT NULL");
  if (query.q) {
    where.push("instr(lower(body), lower(?)) > 0");
    args.push(query.q);
  }
  if (query.tag) {
    where.push(HAS_TAG);
    args.push(query.tag);
  }
  if (query.excludeTag) {
    where.push(`NOT ${HAS_TAG}`);
    args.push(query.excludeTag);
  }
  // 添付と送信も同じ条件で引くので、件数の上限は id の副問い合わせで掛ける。
  const order = query.view === "archive" ? "archived_at DESC, id" : "created_at DESC, id";
  const limited = `id IN (SELECT id FROM memo WHERE ${where.join(" AND ")} ORDER BY ${order} LIMIT ${query.limit})`;
  return selectMemos(db, limited, order, args);
}

/** 削除したメモも返す。呼び出し側が deletedAt を見る。 */
export async function getMemo(db: D1Database, id: string): Promise<MemoDto | null> {
  return (await selectMemos(db, "id = ?", "id", [id]))[0] ?? null;
}

/** `cursor` より後に変わったメモ。削除の印も含む。 */
export const changesSince = (db: D1Database, cursor: number, upTo = Number.MAX_SAFE_INTEGER) =>
  selectMemos(db, "rev > ? AND rev <= ?", "rev", [cursor, upTo]);

export async function currentRev(db: D1Database): Promise<number> {
  return (await db.prepare("SELECT value FROM memo_counter WHERE name = 'rev'").first<number>("value")) ?? 0;
}

// --- 端末からの変更 ---

/** 端末から届いたメモ1件を受け入れる。 */
export async function applyDeviceChange({ db, files }: Stores, change: MemoDto): Promise<void> {
  const existing = await getMemo(db, change.id);
  if (existing?.deletedAt != null) return; // 削除は編集に勝つ。復活させない。

  if (change.deletedAt != null) {
    if (existing) await deleteMemo({ db, files }, existing, change.deletedAt);
    return;
  }

  const statements = [bumpRev(db)];
  const contentWins = !existing || change.updatedAt >= existing.updatedAt;
  let dropped: AttachmentDto[] = [];
  if (contentWins) {
    statements.push(
      db
        .prepare(
          `INSERT INTO memo (id, body, created_at, updated_at, entry_point, source_app, evaluated, archived_at, rev)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ${REV})
           ON CONFLICT(id) DO UPDATE SET body = excluded.body, updated_at = excluded.updated_at,
             evaluated = MAX(evaluated, excluded.evaluated), archived_at = excluded.archived_at, rev = excluded.rev`,
        )
        .bind(
          change.id,
          change.body,
          change.createdAt,
          change.updatedAt,
          change.entryPoint,
          change.sourceApp,
          change.evaluated ? 1 : 0,
          change.archivedAt,
        ),
    );
    dropped = await droppedByDevice(db, existing, change);
    for (const a of dropped) statements.push(db.prepare("DELETE FROM memo_attachment WHERE id = ?").bind(a.id));
    for (const a of change.attachments) {
      // 実体が先に届いていれば行はすでにあり、stored は 1 のまま残る。
      statements.push(
        db
          .prepare(
            `INSERT INTO memo_attachment (id, memo_id, mime_type, file_name, size_bytes, stored, device_known) VALUES (?, ?, ?, ?, ?, 0, 1)
             ON CONFLICT(id) DO UPDATE SET memo_id = excluded.memo_id, mime_type = excluded.mime_type,
               file_name = excluded.file_name, size_bytes = excluded.size_bytes, device_known = 1`,
          )
          .bind(a.id, change.id, a.mimeType, a.fileName, a.sizeBytes),
      );
    }
  } else {
    statements.push(
      db.prepare(`UPDATE memo SET evaluated = MAX(evaluated, ?), rev = ${REV} WHERE id = ?`).bind(change.evaluated ? 1 : 0, change.id),
    );
    // 本文で負けても、端末が一覧に載せた添付は、端末が知っているものになる。
    for (const a of change.attachments) {
      statements.push(db.prepare("UPDATE memo_attachment SET device_known = 1 WHERE id = ? AND memo_id = ?").bind(a.id, change.id));
    }
  }

  // 端末の送信の写しは、届いた内容にする。サーバーの転送（origin = 'SERVER'）の行は端末が知らないので残す。
  // 送信を持たない今の端末が前の版のメモを送り直したときは、前の版が送った記録を消さない。
  if (change.deliveries.length > 0) {
    statements.push(db.prepare("DELETE FROM memo_delivery WHERE memo_id = ? AND origin = 'DEVICE'").bind(change.id));
  }
  for (const d of change.deliveries) {
    statements.push(
      db
        .prepare("INSERT INTO memo_delivery (id, memo_id, destination_name, status, last_error, sent_at) VALUES (?, ?, ?, ?, ?, ?)")
        .bind(d.id, change.id, d.destinationName, d.status, d.lastError, d.sentAt),
    );
  }
  await db.batch(statements);
  await removeFiles(files, dropped);
}

/**
 * 端末の一覧に無いので消す添付。端末が知っている添付だけを消す。
 * サーバーの外のプログラムが置いた添付は、端末が受け取る前に古い一覧が届いても残す。
 */
async function droppedByDevice(db: D1Database, existing: MemoDto | null, change: MemoDto): Promise<AttachmentDto[]> {
  const kept = new Set(change.attachments.map((a) => a.id));
  const missing = (existing?.attachments ?? []).filter((a) => !kept.has(a.id));
  if (missing.length === 0) return [];
  const { results } = await db
    .prepare("SELECT id FROM memo_attachment WHERE memo_id = ? AND device_known = 1")
    .bind(change.id)
    .all<{ id: string }>();
  const known = new Set(results.map((r) => r.id));
  return missing.filter((a) => known.has(a.id));
}

/**
 * メモに削除の印を付け、本文、添付、送信の写し、タグを消す。
 * このメモから作ったメディアとブックマークは残し、元のメモを指す印だけを外す。
 */
async function deleteMemo({ db, files }: Stores, memo: MemoDto, deletedAt: number): Promise<void> {
  await db.batch([
    bumpRev(db),
    db.prepare(`UPDATE memo SET body = '', deleted_at = ?, updated_at = ?, rev = ${REV} WHERE id = ?`).bind(deletedAt, deletedAt, memo.id),
    db.prepare("DELETE FROM memo_attachment WHERE memo_id = ?").bind(memo.id),
    db.prepare("DELETE FROM memo_delivery WHERE memo_id = ?").bind(memo.id),
    db.prepare("DELETE FROM memo_tag WHERE memo_id = ?").bind(memo.id),
    db.prepare("UPDATE media SET source_memo_id = NULL WHERE source_memo_id = ?").bind(memo.id),
    db.prepare("UPDATE bookmark SET source_memo_id = NULL WHERE source_memo_id = ?").bind(memo.id),
    sweepStatement(db),
  ]);
  await removeFiles(files, memo.attachments);
}

async function removeFiles(files: R2Bucket, attachments: AttachmentDto[]): Promise<void> {
  const keys = attachments.filter((a) => a.stored).map((a) => a.id);
  if (keys.length > 0) await files.delete(keys);
}

// --- Web と Claude からの操作 ---

export type WebError = { error: string; status: 400 | 404 | 409 };
export type WebResult = { memo: MemoDto } | WebError;

const NOT_FOUND: WebError = { error: "メモがない", status: 404 };
const LOCKED: WebError = { error: "送信を始めたメモは変えられない", status: 409 };

/**
 * Web、Claude、端末で記録する。添付は先に届いている。
 * 端末は通信できない間に記録したものを後から送るので、記録した時刻（createdAt）と入口（entryPoint）を持ってくる。
 * 先の時刻は今に丸める。
 */
export async function createWebMemo(
  { db }: Stores,
  input: { id: string; body: string; sourceApp: string | null; tags: string[]; entryPoint?: EntryPoint; createdAt?: number },
  now: number,
): Promise<WebResult> {
  const sent = await getMemo(db, input.id);
  if (sent) return sent.deletedAt == null ? { memo: sent } : NOT_FOUND; // 送り直しでも同じ1件を返す。
  const attached = await db.prepare("SELECT COUNT(*) AS n FROM memo_attachment WHERE memo_id = ?").bind(input.id).first<number>("n");
  if (input.body.trim() === "" && (attached ?? 0) === 0) return { error: "本文か添付が要る", status: 400 };
  const createdAt = Math.min(input.createdAt ?? now, now);
  await db.batch([
    bumpRev(db),
    db
      .prepare(
        `INSERT INTO memo (id, body, created_at, updated_at, entry_point, source_app, evaluated, archived_at, rev)
         VALUES (?, ?, ?, ?, ?, ?, 0, NULL, ${REV})`,
      )
      .bind(input.id, input.body, createdAt, now, input.entryPoint ?? "WEB", input.sourceApp),
    ...(input.tags.length > 0 ? addTagStatements(db, "memo", input.id, input.tags, new Date(now)) : []),
  ]);
  return { memo: (await getMemo(db, input.id))! };
}

async function editable(db: D1Database, id: string): Promise<MemoDto | WebError> {
  const memo = await getMemo(db, id);
  if (!memo || memo.deletedAt != null) return NOT_FOUND;
  return isLocked(memo) ? LOCKED : memo;
}

/** 本文、タグ、アーカイブの変更。`tags` は付け直し。どれか1つでよい。 */
export type MemoEdit = { body?: string; tags?: string[]; archived?: boolean };

/** 送信を始めたメモは本文を直せないが、タグは付け外しできる。タグは転送先に送るものではないからである。 */
export async function editWebMemo({ db }: Stores, id: string, change: MemoEdit, now: number): Promise<WebResult> {
  const memo = await getMemo(db, id);
  if (!memo || memo.deletedAt != null) return NOT_FOUND;
  const statements = [bumpRev(db)];
  if (change.body !== undefined) {
    if (isLocked(memo)) return LOCKED;
    if (change.body.trim() === "" && memo.attachments.length === 0) return { error: "本文か添付が要る", status: 400 };
    statements.push(db.prepare("UPDATE memo SET body = ?, updated_at = ? WHERE id = ?").bind(change.body, now, id));
  }
  if (change.tags) statements.push(...retagStatements(db, "memo", id, change.tags, new Date(now)));
  // アーカイブは本人の整理なので、送信を始めたメモでもできる。端末が後から送ってきても、今の時刻で記録する。
  if (change.archived === true) statements.push(db.prepare("UPDATE memo SET archived_at = COALESCE(archived_at, ?) WHERE id = ?").bind(now, id));
  if (change.archived === false) statements.push(db.prepare("UPDATE memo SET archived_at = NULL WHERE id = ?").bind(id));
  // タグだけの変更でも端末に届くよう、変更の番号は進める。updatedAt は本文の競合の判定に使うので変えない。
  statements.push(db.prepare(`UPDATE memo SET rev = ${REV} WHERE id = ?`).bind(id));
  await db.batch(statements);
  return { memo: (await getMemo(db, id))! };
}

/** タグを足すだけ・外すだけの変更。外のプログラムが、本人の付けたタグを知らずに印を付けるために使う。 */
export async function tagWebMemo(
  { db }: Stores,
  id: string,
  change: { add: string[]; remove: string[] },
  now: number,
): Promise<WebResult> {
  const memo = await getMemo(db, id);
  if (!memo || memo.deletedAt != null) return NOT_FOUND;
  await db.batch([
    bumpRev(db),
    ...removeTagStatements(db, "memo", id, change.remove),
    ...addTagStatements(db, "memo", id, change.add, new Date(now)),
    db.prepare(`UPDATE memo SET rev = ${REV} WHERE id = ?`).bind(id),
  ]);
  return { memo: (await getMemo(db, id))! };
}

export async function removeWebAttachment({ db, files }: Stores, id: string, attachmentId: string, now: number): Promise<WebResult> {
  const memo = await editable(db, id);
  if ("error" in memo) return memo;
  const attachment = memo.attachments.find((a) => a.id === attachmentId);
  if (!attachment) return { error: "添付がない", status: 404 };
  if (memo.body.trim() === "" && memo.attachments.length === 1) return { error: "本文か添付が要る", status: 400 };
  await db.batch([
    bumpRev(db),
    db.prepare("DELETE FROM memo_attachment WHERE id = ?").bind(attachmentId),
    db.prepare(`UPDATE memo SET updated_at = ?, rev = ${REV} WHERE id = ?`).bind(now, id),
  ]);
  await removeFiles(files, [attachment]);
  return { memo: (await getMemo(db, id))! };
}

export async function deleteWebMemo(stores: Stores, id: string, now: number): Promise<WebError | { deleted: true }> {
  const memo = await editable(stores.db, id);
  if ("error" in memo) return memo;
  await deleteMemo(stores, memo, now);
  return { deleted: true };
}

// --- 添付の実体 ---

export type PutResult = { ok: true } | { error: string; status: 400 | 409 | 413 };

/** 添付の実体を置く。メモより先に届く。 */
export async function putAttachment(
  { db, files }: Stores,
  input: { id: string; memoId: string; fileName: string; mimeType: string; data: ArrayBuffer },
): Promise<PutResult> {
  if (!isSupportedMimeType(input.mimeType)) return { error: "画像、PDF、MP4の動画以外は受け付けない", status: 400 };
  if (input.data.byteLength > MAX_ATTACHMENT_BYTES) return { error: "添付は25MBまで", status: 413 };
  const memo = await getMemo(db, input.memoId);
  if (memo?.deletedAt != null) return { error: "メモは削除されている", status: 409 };
  await files.put(input.id, input.data, { httpMetadata: { contentType: input.mimeType } });
  const statements = [
    db
      .prepare(
        `INSERT INTO memo_attachment (id, memo_id, mime_type, file_name, size_bytes, stored) VALUES (?, ?, ?, ?, ?, 1)
         ON CONFLICT(id) DO UPDATE SET stored = 1, mime_type = excluded.mime_type, file_name = excluded.file_name,
           size_bytes = excluded.size_bytes`,
      )
      .bind(input.id, input.memoId, input.mimeType, input.fileName, input.data.byteLength),
  ];
  // 既にあるメモに新しい実体が加わったら、端末に届くよう更新日時を1ミリ秒だけ進める。
  // 今の時刻にしないのは、同じ添付を先に送った端末の、後から届く本文の編集に勝たないためである。
  if (memo && !memo.attachments.some((a) => a.id === input.id && a.stored)) {
    statements.push(bumpRev(db), db.prepare(`UPDATE memo SET updated_at = updated_at + 1, rev = ${REV} WHERE id = ?`).bind(memo.id));
  }
  await db.batch(statements);
  return { ok: true };
}

export async function getAttachment({ db, files }: Stores, id: string): Promise<{ row: AttachmentDto; body: ReadableStream } | null> {
  const row = await db.prepare("SELECT * FROM memo_attachment WHERE id = ? AND stored = 1").bind(id).first<AttachmentRow>();
  if (!row) return null;
  const object = await files.get(id);
  if (!object) return null;
  return {
    row: { id: row.id, mimeType: row.mime_type, fileName: row.file_name, sizeBytes: row.size_bytes, stored: true },
    body: object.body,
  };
}

// --- 掃除 ---

/** 削除から90日を過ぎた印を消す。毎日の Cron で呼ぶ。 */
export async function purgeTombstones(db: D1Database, now: number): Promise<void> {
  const before = now - TOMBSTONE_DAYS * 24 * 60 * 60 * 1000;
  await db.prepare("DELETE FROM memo WHERE deleted_at IS NOT NULL AND deleted_at < ?").bind(before).run();
}
