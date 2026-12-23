import type { Reply } from "./helpers";
import { memoApp } from "./memo-helpers";

type Json = Record<string, any>;

// メディアとブックマークの API を、取り込みのプログラムと Web の視点で叩く。API の形は plans/media-bookmarks/api.md にある。
export function libraryApp(start: string, options: Parameters<typeof memoApp>[1] = {}) {
  const jt = memoApp(start, options);
  const { call } = jt;
  const url = (path: string) => `https://jottoss.test${path}`;

  /**
   * 本体がファイルの要求を送る。HTTP のクライアントと同じく content-length を付ける。
   * `length` に数を渡すとその長さを名乗り、null を渡すと長さを名乗らない。
   */
  async function put(path: string, data: Uint8Array | string, mimeType: string, options: { length?: number | null } = {}): Promise<Reply> {
    const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
    const headers: Record<string, string> = { "content-type": mimeType };
    const length = options.length === undefined ? bytes.byteLength : options.length;
    if (length !== null) headers["content-length"] = String(length);
    const res = await jt.fetch(url(path), { method: "PUT", headers, body: bytes });
    const isJson = res.headers.get("content-type")?.includes("application/json");
    return { status: res.status, body: isJson ? await res.json() : { text: await res.text() } };
  }

  /** 実体かサムネイルを取り出す。 */
  async function get(path: string, headers: Record<string, string> = {}) {
    const res = await jt.fetch(url(path), { headers });
    const text = new TextDecoder().decode(await res.arrayBuffer());
    return { status: res.status, text: res.status === 200 || res.status === 206 ? text : "", type: res.headers.get("content-type"), headers: res.headers };
  }

  return {
    ...jt,
    put,
    get,
    addMedia: (id: string, extra: Json = {}) => call("POST", "/api/media", { id, ...extra }),
    listMedia: (query = "") => call("GET", `/api/media${query}`),
    /** 実体の届いたメディアを作る。本体は id の文字にする。 */
    async storedMedia(id: string, extra: Json = {}, mimeType = "image/png") {
      await call("POST", "/api/media", { id, ...extra });
      return put(`/api/media/${id}/file`, id, mimeType);
    },
    addBookmark: (id: string, extra: Json = {}) => call("POST", "/api/bookmarks", { id, ...extra }),
    listBookmarks: (query = "") => call("GET", `/api/bookmarks${query}`),
  };
}

export const mediaIds = (reply: Reply) => (reply.body.media as Json[]).map((m) => m.id);
export const bookmarkIds = (reply: Reply) => (reply.body.bookmarks as Json[]).map((b) => b.id);
