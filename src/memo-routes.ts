// メモ（Inbox）の API。Quik の server/src/routes/ を引き継いだ。app.ts が /api の下に取り付ける。
// - /api/sync: 端末の同期。今の端末は、変更を送らずに（changes を空にして）サーバーの変更を受け取るだけに使う
// - /api/attachments: 添付の実体。端末と Web が使う
// - /api/memos: Web、Claude（MCP）、端末が使う
// - /api/x: 端末が X のポストを読む

import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import {
  DELIVERY_STATUSES,
  ENTRY_POINTS,
  MAX_ATTACHMENT_BYTES,
  type EntryPoint,
  type AttachmentDto,
  type DeliveryDto,
  type MemoDetailResponse,
  type MemoDto,
  type MemoListResponse,
  type SyncRequest,
  type SyncResponse,
  type XPostResponse,
} from "./memo-contract";
import {
  DEFAULT_LIMIT,
  MAX_LIMIT,
  applyDeviceChange,
  changesSince,
  createWebMemo,
  currentRev,
  deleteWebMemo,
  editWebMemo,
  getAttachment,
  getMemo,
  listMemos,
  putAttachment,
  removeWebAttachment,
  tagWebMemo,
  type MemoEdit,
  type MemoQuery,
  type Stores,
} from "./memos";
import { countsFromMemos } from "./library";
import { parseTags, TAGS_ERROR } from "./tags";
import { taskIdsFromMemos } from "./tasks";
import { readXPost, type PostSource } from "./xpost";

export type MemoDeps = {
  /** 今の時刻（Unix 時刻のミリ秒）。 */
  now: () => number;
  /** X のポストを読む手段。 */
  xSource: PostSource;
};

type App = Hono<{ Bindings: Env }>;

export function memoRoutes(deps: MemoDeps): App {
  const api: App = new Hono();
  const stores = (env: Env): Stores => ({ db: env.DB, files: env.FILES });

  api.post("/sync", async (c) => {
    const input = parseSync(await readJson(c.req.raw));
    if (typeof input === "string") return c.json({ error: input }, 400);
    for (const change of input.changes) await applyDeviceChange(stores(c.env), change);
    const response: SyncResponse = { cursor: await currentRev(c.env.DB), changes: await changesSince(c.env.DB, input.cursor) };
    return c.json(response);
  });

  api.put(
    "/attachments/:id",
    // Content-Length のない要求でも、上限を超えて読み込まない。
    bodyLimit({ maxSize: MAX_ATTACHMENT_BYTES, onError: (c) => c.json({ error: "添付は25MBまで" }, 413) }),
    async (c) => {
      const id = c.req.param("id");
      const memoId = c.req.query("memoId");
      const fileName = c.req.query("fileName");
      const mimeType = (c.req.header("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
      if (!isId(id) || !isId(memoId) || !fileName) return c.json({ error: "id、memoId、fileName が要る" }, 400);
      const data = await c.req.arrayBuffer();
      const result = await putAttachment(stores(c.env), { id, memoId, fileName: fileName.slice(0, 200), mimeType, data });
      return "error" in result ? c.json({ error: result.error }, result.status) : c.json(result);
    },
  );

  api.get("/attachments/:id", async (c) => {
    const found = await getAttachment(stores(c.env), c.req.param("id"));
    if (!found) return c.json({ error: "添付がない" }, 404);
    return new Response(found.body, {
      headers: {
        "content-type": found.row.mimeType,
        "content-disposition": `inline; filename*=UTF-8''${encodeURIComponent(found.row.fileName)}`,
        "cache-control": "private, max-age=3600",
        // 利用者が上げたファイルを、この Web アプリの権限で動かさない。
        "content-security-policy": "sandbox",
        "x-content-type-options": "nosniff",
      },
    });
  });

  api.get("/memos", async (c) => {
    const query = parseMemoQuery(c.req.query());
    if (typeof query === "string") return c.json({ error: query }, 400);
    const memos = await listMemos(c.env.DB, query);
    const ids = memos.map((m) => m.id);
    const [taskIds, counts] = await Promise.all([taskIdsFromMemos(c.env.DB, ids), countsFromMemos(c.env.DB, ids)]);
    return c.json<MemoListResponse>({ memos, taskIds, ...counts });
  });

  api.get("/memos/:id", async (c) => {
    const memo = await getMemo(c.env.DB, c.req.param("id"));
    if (!memo || memo.deletedAt != null) return c.json({ error: "メモがない" }, 404);
    const taskIds = await taskIdsFromMemos(c.env.DB, [memo.id]);
    return c.json<MemoDetailResponse>({ memo, taskId: taskIds[memo.id] ?? null });
  });

  api.post("/memos", async (c) => {
    const input = await readJson(c.req.raw);
    if (!isRecord(input) || !isId(input.id) || typeof input.body !== "string") return c.json({ error: "id と body が要る" }, 400);
    const sourceApp = input.sourceApp ?? null;
    if (sourceApp !== null && (typeof sourceApp !== "string" || sourceApp.length > 100)) {
      return c.json({ error: "sourceApp は100文字までの文字列にする" }, 400);
    }
    const tags = input.tags === undefined ? [] : parseTags(input.tags);
    if (!tags) return c.json({ error: TAGS_ERROR }, 400);
    const entryPoint = input.entryPoint ?? "WEB";
    if (!(ENTRY_POINTS as readonly unknown[]).includes(entryPoint)) return c.json({ error: `entryPoint は ${ENTRY_POINTS.join("・")} のどれかにする` }, 400);
    const createdAt = input.createdAt;
    if (createdAt !== undefined && !isTime(createdAt)) return c.json({ error: "createdAt は Unix 時刻のミリ秒にする" }, 400);
    const result = await createWebMemo(
      stores(c.env),
      { id: input.id, body: input.body, sourceApp, tags, entryPoint: entryPoint as EntryPoint, createdAt },
      deps.now(),
    );
    return "error" in result ? c.json({ error: result.error }, result.status) : c.json(result, 201);
  });

  api.patch("/memos/:id", async (c) => {
    const change = parseMemoEdit(await readJson(c.req.raw));
    if (typeof change === "string") return c.json({ error: change }, 400);
    const result = await editWebMemo(stores(c.env), c.req.param("id"), change, deps.now());
    return "error" in result ? c.json({ error: result.error }, result.status) : c.json(result);
  });

  api.post("/memos/:id/tags", async (c) => {
    const change = parseTagChange(await readJson(c.req.raw));
    if (typeof change === "string") return c.json({ error: change }, 400);
    const result = await tagWebMemo(stores(c.env), c.req.param("id"), change, deps.now());
    return "error" in result ? c.json({ error: result.error }, result.status) : c.json(result);
  });

  api.delete("/memos/:id", async (c) => {
    const result = await deleteWebMemo(stores(c.env), c.req.param("id"), deps.now());
    return "error" in result ? c.json({ error: result.error }, result.status) : c.json(result);
  });

  api.delete("/memos/:id/attachments/:attachmentId", async (c) => {
    const result = await removeWebAttachment(stores(c.env), c.req.param("id"), c.req.param("attachmentId"), deps.now());
    return "error" in result ? c.json({ error: result.error }, result.status) : c.json(result);
  });

  api.get("/x/posts/:id", async (c) =>
    c.json<XPostResponse>(await readXPost(c.env.DB, deps.xSource, c.req.param("id"), deps.now())),
  );

  return api;
}

// ここから下は HTTP の入力を検証してドメインの型に変える境界である。

async function readJson(request: Request): Promise<unknown> {
  return request.json().catch(() => null);
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** 添付の実体の名前や URL にそのまま入るので、形を絞る。 */
const isId = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(value);

const isTime = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const isTimeOrNull = (value: unknown): value is number | null => value === null || isTime(value);
const isTextOrNull = (value: unknown): value is string | null => value === null || typeof value === "string";

/** 既定は inbox の新しい50件。q は本文の部分一致。tag と excludeTag はタグの名前。 */
export function parseMemoQuery(query: Record<string, string | undefined>): MemoQuery | string {
  const view = query.view ?? "inbox";
  if (view !== "inbox" && view !== "archive" && view !== "all") return "view は inbox・archive・all のどれかにする";
  const limit = query.limit === undefined ? DEFAULT_LIMIT : Number(query.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) return `limit は1から${MAX_LIMIT}の整数にする`;
  return { view, q: query.q?.trim() || null, tag: query.tag?.trim() || null, excludeTag: query.excludeTag?.trim() || null, limit };
}

/** `PATCH /api/memos/:id` の本文。body、tags、archived のどれか1つでよい。 */
function parseMemoEdit(input: unknown): MemoEdit | string {
  const missing = "body、tags、archived のどれかが要る";
  if (!isRecord(input)) return missing;
  const change: MemoEdit = {};
  if ("body" in input) {
    if (typeof input.body !== "string") return "body は文字列にする";
    change.body = input.body;
  }
  if ("tags" in input) {
    const tags = parseTags(input.tags);
    if (!tags) return TAGS_ERROR;
    change.tags = tags;
  }
  if ("archived" in input) {
    if (typeof input.archived !== "boolean") return "archived は true か false にする";
    change.archived = input.archived;
  }
  return Object.keys(change).length > 0 ? change : missing;
}

/** `POST /api/memos/:id/tags` の本文。add と remove のどちらか一方でよい。 */
function parseTagChange(input: unknown): { add: string[]; remove: string[] } | string {
  const error = "add か remove に、50字までのタグの名前の配列を書く";
  if (!isRecord(input) || (!("add" in input) && !("remove" in input))) return error;
  const add = "add" in input ? parseTags(input.add) : [];
  const remove = "remove" in input ? parseTags(input.remove) : [];
  return add && remove ? { add, remove } : error;
}

/** 端末から届いた同期の要求を確かめる。誤りは理由の文字列で返す。 */
export function parseSync(input: unknown): SyncRequest | string {
  if (!isRecord(input) || !isTime(input.cursor) || !Array.isArray(input.changes)) return "cursor と changes が要る";
  const changes: MemoDto[] = [];
  for (const raw of input.changes) {
    const memo = parseMemo(raw);
    if (typeof memo === "string") return memo;
    changes.push(memo);
  }
  return { cursor: input.cursor, changes };
}

function parseMemo(m: unknown): MemoDto | string {
  if (!isRecord(m) || !isId(m.id)) return "メモの id が正しくない";
  const where = `メモ ${m.id}`;
  if (typeof m.body !== "string" || !isTime(m.createdAt) || !isTime(m.updatedAt)) return `${where}: body、createdAt、updatedAt が要る`;
  if (!(ENTRY_POINTS as readonly unknown[]).includes(m.entryPoint)) return `${where}: entryPoint が正しくない`;
  const sourceApp = m.sourceApp ?? null;
  const archivedAt = m.archivedAt ?? null;
  const deletedAt = m.deletedAt ?? null;
  if (!isTextOrNull(sourceApp) || typeof m.evaluated !== "boolean") return `${where}: sourceApp か evaluated が正しくない`;
  if (!isTimeOrNull(archivedAt) || !isTimeOrNull(deletedAt)) return `${where}: archivedAt か deletedAt が正しくない`;
  if (!Array.isArray(m.attachments) || !Array.isArray(m.deliveries)) return `${where}: attachments と deliveries が要る`;

  const attachments: AttachmentDto[] = [];
  for (const a of m.attachments) {
    if (!isRecord(a) || !isId(a.id) || typeof a.mimeType !== "string" || typeof a.fileName !== "string" || !isTime(a.sizeBytes)) {
      return `${where}: 添付が正しくない`;
    }
    attachments.push({ id: a.id, mimeType: a.mimeType, fileName: a.fileName, sizeBytes: a.sizeBytes, stored: a.stored === true });
  }
  const deliveries: DeliveryDto[] = [];
  for (const d of m.deliveries) {
    if (!isRecord(d) || !isId(d.id) || typeof d.destinationName !== "string") return `${where}: 送信が正しくない`;
    const status = DELIVERY_STATUSES.find((s) => s === d.status);
    const lastError = d.lastError ?? null;
    const sentAt = d.sentAt ?? null;
    if (!status || !isTextOrNull(lastError) || !isTimeOrNull(sentAt)) return `${where}: 送信が正しくない`;
    deliveries.push({ id: d.id, destinationName: d.destinationName, status, lastError, sentAt });
  }
  return {
    id: m.id,
    body: m.body,
    createdAt: m.createdAt,
    updatedAt: m.updatedAt,
    entryPoint: m.entryPoint as string,
    sourceApp,
    evaluated: m.evaluated,
    archivedAt,
    deletedAt,
    attachments,
    deliveries,
    tags: [], // 端末はタグを送らない。届いても読まない。
  };
}
