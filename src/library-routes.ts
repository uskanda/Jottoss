// メディアとブックマークの API。app.ts が /api の下に取り付ける。形と決まりは plans/media-bookmarks/api.md にある。
// - /api/media: 画像と動画。項目を JSON で作ってから、実体を PUT で送る
// - /api/bookmarks: Web ページ

import { Hono, type Context } from "hono";
import {
  BOOKMARK_LIMIT,
  FILE_NAME_MAX,
  LIBRARY_SORTS,
  LIST_MAX,
  MAX_MEDIA_BYTES,
  MAX_THUMBNAIL_BYTES,
  MEDIA_LIMIT,
  NOTE_MAX,
  SUMMARY_MAX,
  TITLE_MAX,
  URL_MAX,
  type LibrarySort,
  type ThumbnailDto,
} from "./library-contract";
import {
  BOOKMARK,
  MEDIA,
  copyAttachmentToMedia,
  createBookmark,
  createMedia,
  deleteItem,
  editItem,
  getItem,
  isMediaType,
  listBookmarks,
  listMedia,
  parseCursor,
  putMediaFile,
  putThumbnail,
  removeThumbnail,
  serveMediaFile,
  serveThumbnail,
  tagItem,
  type BookmarkQuery,
  type Cursor,
  type Edit,
  type Kind,
  type LibraryError,
  type MediaQuery,
  type NewBookmark,
  type NewMedia,
  type TagChange,
  type Upload,
} from "./library";
import type { Stores } from "./memos";
import { parseTags, TAGS_ERROR, type TagSource } from "./tags";

export type LibraryDeps = {
  /** 今の時刻（Unix 時刻のミリ秒）。 */
  now: () => number;
};

type App = Hono<{ Bindings: Env }>;
type Ctx = Context<{ Bindings: Env }>;

export function libraryRoutes(deps: LibraryDeps): App {
  const api: App = new Hono();
  const stores = (env: Env): Stores => ({ db: env.DB, files: env.FILES });
  const failed = (c: Ctx, failure: LibraryError) => c.json({ error: failure.error }, failure.status);

  api.post("/media", async (c) => {
    const input = parseNewMedia(await readJson(c.req.raw));
    if (typeof input === "string") return c.json({ error: input }, 400);
    const result = await createMedia(c.env.DB, input, deps.now());
    return "error" in result ? failed(c, result) : c.json(result, result.created ? 201 : 200);
  });

  api.get("/media", async (c) => {
    const query = parseMediaQuery(c.req.query());
    if (typeof query === "string") return c.json({ error: query }, 400);
    const { items, nextCursor } = await listMedia(c.env.DB, query);
    return c.json({ media: items, nextCursor });
  });

  api.post("/bookmarks", async (c) => {
    const input = parseNewBookmark(await readJson(c.req.raw));
    if (typeof input === "string") return c.json({ error: input }, 400);
    const result = await createBookmark(c.env.DB, input, deps.now());
    return "error" in result ? failed(c, result) : c.json(result, result.created ? 201 : 200);
  });

  api.get("/bookmarks", async (c) => {
    const query = parseBookmarkQuery(c.req.query());
    if (typeof query === "string") return c.json({ error: query }, 400);
    const { items, nextCursor } = await listBookmarks(c.env.DB, query);
    return c.json({ bookmarks: items, nextCursor });
  });

  // メディアの実体。本体は読み込まずに R2 へ流す。
  api.put("/media/:id/file", async (c) => {
    const upload = readUpload(c.req.raw, FILE);
    if ("error" in upload) return c.json({ error: upload.error }, upload.status);
    const id = c.req.param("id");
    const fileName = c.req.query("fileName")?.trim().slice(0, FILE_NAME_MAX) || id;
    const media = await putMediaFile(stores(c.env), id, upload, fileName, deps.now());
    return "error" in media ? failed(c, media) : c.json({ media });
  });

  api.post("/media/:id/file", async (c) => {
    const { attachmentId } = await readJson(c.req.raw);
    if (!isId(attachmentId)) return c.json({ error: "attachmentId に添付の id を書く" }, 400);
    const media = await copyAttachmentToMedia(stores(c.env), c.req.param("id"), attachmentId, deps.now());
    return "error" in media ? failed(c, media) : c.json({ media });
  });

  api.get("/media/:id/file", async (c) => {
    return (await serveMediaFile(stores(c.env), c.req.param("id"), c.req.raw)) ?? c.json({ error: "実体がない" }, 404);
  });

  // ここから下は、メディアとブックマークで同じに動く API である。応答の名前だけが違う。
  function shared<T extends { thumbnail: ThumbnailDto | null }>(kind: Kind<T, never>, path: string, parseEdit: (body: Body) => Edit | string) {
    const reply = (c: Ctx, item: T | LibraryError) => ("error" in item ? failed(c, item) : c.json({ [kind.name]: item }));

    api.get(`${path}/:id`, async (c) => {
      const item = await getItem(c.env.DB, kind, c.req.param("id"));
      return item ? c.json({ [kind.name]: item }) : c.json({ error: `${kind.label}がない` }, 404);
    });

    api.patch(`${path}/:id`, async (c) => {
      const change = parseEdit(await readJson(c.req.raw));
      if (typeof change === "string") return c.json({ error: change }, 400);
      return reply(c, await editItem(c.env.DB, kind, c.req.param("id"), change, deps.now()));
    });

    api.post(`${path}/:id/tags`, async (c) => {
      const change = parseTagChange(await readJson(c.req.raw));
      if (typeof change === "string") return c.json({ error: change }, 400);
      return reply(c, await tagItem(c.env.DB, kind, c.req.param("id"), change, deps.now()));
    });

    api.delete(`${path}/:id`, async (c) => {
      const result = await deleteItem(stores(c.env), kind, c.req.param("id"), deps.now());
      return "error" in result ? failed(c, result) : c.json(result);
    });

    api.put(`${path}/:id/thumbnail`, async (c) => {
      const upload = readUpload(c.req.raw, THUMBNAIL);
      if ("error" in upload) return c.json({ error: upload.error }, upload.status);
      return reply(c, await putThumbnail(stores(c.env), kind, c.req.param("id"), upload, deps.now()));
    });

    api.get(`${path}/:id/thumbnail`, async (c) => {
      const served = await serveThumbnail(stores(c.env), kind, c.req.param("id"), c.req.raw);
      return served ?? c.json({ error: "サムネイルがない" }, 404);
    });

    api.delete(`${path}/:id/thumbnail`, async (c) => reply(c, await removeThumbnail(stores(c.env), kind, c.req.param("id"), deps.now())));
  }

  shared(MEDIA, "/media", parseMediaEdit);
  shared(BOOKMARK, "/bookmarks", parseBookmarkEdit);

  return api;
}

// ここから下は HTTP の入力を検証してドメインの型に変える境界である。誤りは理由の文字列で返す。

type Body = Record<string, unknown>;

async function readJson(request: Request): Promise<Body> {
  const body: unknown = await request.json().catch(() => null);
  return typeof body === "object" && body !== null && !Array.isArray(body) ? (body as Body) : {};
}

/** R2 の名前や URL にそのまま入るので、形を絞る。メモの id と同じ形である。 */
const isId = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(value);

const ID_ERROR = "id は英数字と _ と - の1〜64字で指定する";
const URL_ERROR = `は http か https の URL を${URL_MAX}字までで指定する`;

/** http か https の URL を、整えた文字列にして返す。同じ URL かどうかは、この文字列で比べる。 */
function parseUrl(value: unknown): string | null {
  if (typeof value !== "string" || value.length > URL_MAX || !URL.canParse(value)) return null;
  const url = new URL(value);
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  return url.href.length > URL_MAX ? null : url.href;
}

/** 前後の空白を落とした文字列。文字列でないか、上限を超えれば null。 */
function parseText(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  return text.length > max ? null : text;
}

const TEXT_ERROR = (name: string, max: number) => `${name} は${max}字までの文字列で指定する`;

function parseTagSource(value: unknown): TagSource | null {
  if (value === undefined) return "user";
  return value === "llm" || value === "user" ? value : null;
}

const TAG_SOURCE_ERROR = "tagSource は llm か user にする";

/** 作るときの、メディアとブックマークで同じ項目。 */
function parseNewItem(body: Body) {
  if (!isId(body.id)) return ID_ERROR;
  const title = body.title === undefined ? "" : parseText(body.title, TITLE_MAX);
  if (title === null) return TEXT_ERROR("title", TITLE_MAX);
  const note = body.note === undefined ? "" : parseText(body.note, NOTE_MAX);
  if (note === null) return TEXT_ERROR("note", NOTE_MAX);
  const tags = body.tags === undefined ? [] : parseTags(body.tags);
  if (!tags) return TAGS_ERROR;
  const tagSource = parseTagSource(body.tagSource);
  if (!tagSource) return TAG_SOURCE_ERROR;
  const sourceMemoId = body.sourceMemoId ?? null;
  if (sourceMemoId !== null && !isId(sourceMemoId)) return "sourceMemoId はメモの id で指定する";
  const createdAt = body.createdAt ?? null;
  if (createdAt !== null && !(typeof createdAt === "number" && Number.isSafeInteger(createdAt) && createdAt >= 0)) {
    return "createdAt は Unix 時刻のミリ秒で指定する";
  }
  return { id: body.id, title, note, tags, tagSource, sourceMemoId, createdAt };
}

/** 省いた URL と null は「無い」。URL として読めなければ undefined。 */
function parseOptionalUrl(value: unknown): string | null | undefined {
  if (value === undefined || value === null) return null;
  return parseUrl(value) ?? undefined;
}

function parseNewMedia(body: Body): NewMedia | string {
  const item = parseNewItem(body);
  if (typeof item === "string") return item;
  const sourceUrl = parseOptionalUrl(body.sourceUrl);
  if (sourceUrl === undefined) return `sourceUrl ${URL_ERROR}`;
  const pageUrl = parseOptionalUrl(body.pageUrl);
  if (pageUrl === undefined) return `pageUrl ${URL_ERROR}`;
  return { ...item, sourceUrl, pageUrl };
}

function parseNewBookmark(body: Body): NewBookmark | string {
  const item = parseNewItem(body);
  if (typeof item === "string") return item;
  const url = parseUrl(body.url);
  if (!url) return `url ${URL_ERROR}`;
  const summary = body.summary === undefined ? "" : parseText(body.summary, SUMMARY_MAX);
  if (summary === null) return TEXT_ERROR("summary", SUMMARY_MAX);
  return { ...item, url, summary };
}

/** `PATCH` の本文のうち、文字の項目とタグを読む。URL は種類ごとに読む。 */
function parseEdit(body: Body, texts: Record<string, number>): Edit | string {
  const change: Edit = { columns: {} };
  for (const [name, max] of Object.entries(texts)) {
    if (!(name in body)) continue;
    const text = parseText(body[name], max);
    if (text === null) return TEXT_ERROR(name, max);
    change.columns[name] = text;
  }
  if ("tags" in body) {
    const tags = parseTags(body.tags);
    if (!tags) return TAGS_ERROR;
    change.tags = tags;
  }
  return change;
}

const isEmpty = (change: Edit) => Object.keys(change.columns).length === 0 && !change.tags;

/** `PATCH /api/media/:id`。sourceUrl と pageUrl は null で消せる。 */
function parseMediaEdit(body: Body): Edit | string {
  const change = parseEdit(body, { title: TITLE_MAX, note: NOTE_MAX });
  if (typeof change === "string") return change;
  for (const [name, column] of [["sourceUrl", "source_url"], ["pageUrl", "page_url"]] as const) {
    if (!(name in body)) continue;
    const url = body[name] === null ? null : parseUrl(body[name]);
    if (url === null && body[name] !== null) return `${name} ${URL_ERROR}。消すときは null にする`;
    change.columns[column] = url;
  }
  return isEmpty(change) ? "title・note・sourceUrl・pageUrl・tags のどれかが要る" : change;
}

/** `PATCH /api/bookmarks/:id`。url は消せない。 */
function parseBookmarkEdit(body: Body): Edit | string {
  const change = parseEdit(body, { title: TITLE_MAX, summary: SUMMARY_MAX, note: NOTE_MAX });
  if (typeof change === "string") return change;
  if ("url" in body) {
    const url = parseUrl(body.url);
    if (!url) return `url ${URL_ERROR}`;
    change.columns.url = url;
  }
  return isEmpty(change) ? "url・title・summary・note・tags のどれかが要る" : change;
}

/** `POST …/:id/tags` の本文。add と remove のどちらか一方でよい。 */
function parseTagChange(body: Body): TagChange | string {
  const error = "add か remove に、50字までのタグの名前の配列を書く";
  if (!("add" in body) && !("remove" in body)) return error;
  const add = "add" in body ? parseTags(body.add) : [];
  const remove = "remove" in body ? parseTags(body.remove) : [];
  if (!add || !remove) return error;
  const source = parseTagSource(body.tagSource);
  return source ? { add, remove, source } : TAG_SOURCE_ERROR;
}

type Query = Record<string, string | undefined>;

const isSort = (value: string): value is LibrarySort => (LIBRARY_SORTS as readonly string[]).includes(value);

/** 一覧の件数、並び、続きを読む位置。 */
function parsePage(query: Query, defaultLimit: number): { limit: number; sort: LibrarySort; cursor: Cursor | null } | string {
  const limit = query.limit === undefined ? defaultLimit : Number(query.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > LIST_MAX) return `limit は1から${LIST_MAX}の整数にする`;
  const sort = query.sort ?? "newest";
  if (!isSort(sort)) return `sort は ${LIBRARY_SORTS.join(" か ")} にする`;
  const cursor = query.cursor === undefined ? null : parseCursor(query.cursor, sort);
  if (query.cursor !== undefined && !cursor) return "cursor は、同じ sort の前の応答の nextCursor にする";
  return { limit, sort, cursor };
}

/** 絞り込みの URL。省けば null、URL として読めなければ undefined。 */
const parseUrlFilter = (value: string | undefined) => (value === undefined ? null : (parseUrl(value) ?? undefined));

function parseMediaQuery(query: Query): MediaQuery | string {
  const page = parsePage(query, MEDIA_LIMIT);
  if (typeof page === "string") return page;
  const { kind } = query;
  if (kind !== undefined && kind !== "image" && kind !== "video") return "kind は image か video にする";
  const sourceUrl = parseUrlFilter(query.sourceUrl);
  if (sourceUrl === undefined) return `sourceUrl ${URL_ERROR}`;
  return { ...page, q: query.q?.trim() || null, tag: query.tag?.trim() || null, kind: kind ?? null, sourceUrl, memoId: query.memoId || null };
}

function parseBookmarkQuery(query: Query): BookmarkQuery | string {
  const page = parsePage(query, BOOKMARK_LIMIT);
  if (typeof page === "string") return page;
  const url = parseUrlFilter(query.url);
  if (url === undefined) return `url ${URL_ERROR}`;
  return { ...page, q: query.q?.trim() || null, tag: query.tag?.trim() || null, url, memoId: query.memoId || null };
}

/** 受けるファイルの種類と大きさ。 */
type UploadRule = { accepts: (mimeType: string) => boolean; maxBytes: number; typeError: string; sizeError: string };

const FILE: UploadRule = {
  accepts: isMediaType,
  maxBytes: MAX_MEDIA_BYTES,
  typeError: "画像と動画だけを受け付ける",
  sizeError: "メディアは100MBまで",
};

const THUMBNAIL: UploadRule = {
  accepts: (mimeType) => mimeType.startsWith("image/"),
  maxBytes: MAX_THUMBNAIL_BYTES,
  typeError: "サムネイルは画像だけを受け付ける",
  sizeError: "サムネイルは5MBまで",
};

/**
 * ファイルを送る要求の頭を確かめる。本体はここでは読まない。
 * 長さを名乗らない要求（分割転送）は受けない。R2 に流すには、先に長さが要るためである。
 */
function readUpload(request: Request, rule: UploadRule): Upload | { error: string; status: 400 | 411 | 413 } {
  const mimeType = (request.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
  if (!rule.accepts(mimeType)) return { error: rule.typeError, status: 400 };
  const declared = request.headers.get("content-length");
  if (declared === null) return { error: "content-length が要る", status: 411 };
  if (!/^\d{1,15}$/.test(declared)) return { error: "content-length が正しくない", status: 400 };
  const length = Number(declared);
  if (length > rule.maxBytes) return { error: rule.sizeError, status: 413 };
  if (length === 0 || !request.body) return { error: "本体が空である", status: 400 };
  return { body: request.body, length, mimeType };
}
