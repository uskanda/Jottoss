import { jottoss, type Reply } from "./helpers";

type Json = Record<string, any>;

// 端末（Quik のアプリ）と Web の視点で、メモの API を叩く。Quik の server/test/helpers.ts から引き継いだ。
export function memoApp(start: string, options: Parameters<typeof jottoss>[1] = {}) {
  const jt = jottoss(start, options);
  const { call } = jt;
  const url = (path: string) => `https://jottoss.test${path}`;

  return {
    ...jt,
    // Web と Claude の操作
    inbox: () => call("GET", "/api/memos"),
    archive: () => call("GET", "/api/memos?view=archive"),
    record: (id: string, body: string, extra: Json = {}) => call("POST", "/api/memos", { id, body, ...extra }),
    edit: (id: string, body: string) => call("PATCH", `/api/memos/${id}`, { body }),
    remove: (id: string) => call("DELETE", `/api/memos/${id}`),
    removeAttachment: (id: string, attachmentId: string) => call("DELETE", `/api/memos/${id}/attachments/${attachmentId}`),
    toTask: (id: string, body: Json = {}) => call("POST", `/api/memos/${id}/task`, body),
    search: (q: string) => call("GET", `/api/search?q=${encodeURIComponent(q)}`),
    // 端末の操作
    xPost: (id: string) => call("GET", `/api/x/posts/${id}`),
    sync: (cursor: number, changes: Json[] = []) => call("POST", "/api/sync", { cursor, changes }),
    async upload(id: string, memoId: string, data: Uint8Array | string, mimeType = "image/png", fileName = "a.png") {
      const res = await jt.fetch(url(`/api/attachments/${id}?memoId=${memoId}&fileName=${encodeURIComponent(fileName)}`), {
        method: "PUT",
        headers: { "content-type": mimeType },
        body: data,
      });
      await res.arrayBuffer();
      return res.status;
    },
    async download(id: string) {
      const res = await jt.fetch(url(`/api/attachments/${id}`));
      const text = new TextDecoder().decode(await res.arrayBuffer());
      return { status: res.status, text: res.ok ? text : "", type: res.headers.get("content-type") };
    },
  };
}

/** 端末が送るメモ。指定しない項目は、端末で記録したばかりのメモの値にする。 */
export function deviceMemo(id: string, overrides: Json = {}): Json {
  return {
    id,
    body: `body ${id}`,
    createdAt: 1000,
    updatedAt: 1000,
    entryPoint: "APP",
    sourceApp: null,
    evaluated: true,
    archivedAt: null,
    deletedAt: null,
    attachments: [],
    deliveries: [],
    ...overrides,
  };
}

export const delivery = (id: string, status: string, overrides: Json = {}): Json => ({
  id,
  destinationName: "ノート",
  status,
  lastError: null,
  sentAt: null,
  ...overrides,
});

export const ids = (reply: Reply) => (reply.body.memos as Json[]).map((m) => m.id);
export const changeIds = (reply: Reply) => (reply.body.changes as Json[]).map((m) => m.id);
