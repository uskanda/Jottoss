// メモの送信待ち。先に端末へ置いてから送るので、通信できないときやログインが切れたときもメモを失わない。
// Chrome の API に直接は触れず、使うものを引数で受け取る（extension/test から動かすため）。

/** これより長い本文は D1 の1行の上限（2MB）を超えうるので、送信待ちに置かない。 */
export const MAX_BODY_LENGTH = 500_000;

/** @typedef {{ id: string, body: string, createdAt: number }} Memo */
/** @typedef {{ kind: "sent" } | { kind: "login" } | { kind: "offline" } | { kind: "rejected", message: string }} Result */

const TIMEOUT_MS = 10_000;

/**
 * 1件を送る。Access のログインが切れていると、JSON ではなくログイン画面へのリダイレクトが返る。
 * id は端末で決めてあり、同じ id を送り直してもサーバーのメモは1件のままである。
 * JSON でない応答は API からのものではないので、成功にも拒否にも数えず、後で送り直す。
 * @param {typeof fetch} fetchFn
 * @param {string} origin
 * @param {Memo} memo
 * @returns {Promise<Result>}
 */
export async function sendMemo(fetchFn, origin, memo) {
  let res, data;
  try {
    res = await fetchFn(`${origin}/api/memos`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...memo, sourceApp: "Chrome" }),
      credentials: "include",
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.type === "opaqueredirect" || res.status === 401 || (res.status >= 300 && res.status < 400)) return { kind: "login" };
    data = await res.json();
  } catch {
    return { kind: "offline" };
  }
  // 404 は、前の送信が届いていて、そのメモを本人がもう消したときに返る。
  if (res.ok || res.status === 404) return { kind: "sent" };
  // 内容が原因の失敗だけを、送り直しても通らないものとして扱う。
  if (res.status === 400 || res.status === 413) {
    return { kind: "rejected", message: data?.error ?? `サーバーが受け付けませんでした (${res.status})` };
  }
  return { kind: "offline" };
}

/**
 * @param {{
 *   load: () => Promise<Memo[]>,
 *   put: (memo: Memo) => Promise<void>,
 *   remove: (id: string) => Promise<void>,
 *   send: (memo: Memo) => Promise<Result>,
 *   onRejected: (memo: Memo, message: string) => void,
 *   newId: () => string,
 *   now: () => number,
 * }} deps load は古い順に返す。onRejected は、送り直しで断られたメモも含めて知らせる。
 */
export function createOutbox({ load, put, remove, send, onRejected, newId, now }) {
  // 同じメモを同時に2回送らないよう、送信は1つずつ動かす。置くのは待たない。
  let tail = Promise.resolve();
  /** 送り終えたメモの結果。先に動いていた送信が、後から置いたメモも送ることがあるので残す。 @type {Map<string, Result>} */
  const settled = new Map();

  /** 送信待ちを古い順に送る。ログイン切れなら、残りも同じ結果になるので止める。 */
  const flushNow = async () => {
    /** @type {Map<string, Result>} */
    const waiting = new Map();
    for (const memo of await load()) {
      const result = await send(memo);
      if (result.kind === "login") break;
      if (result.kind === "offline") {
        waiting.set(memo.id, result);
        continue;
      }
      await remove(memo.id);
      settled.set(memo.id, result);
      if (result.kind === "rejected") onRejected(memo, result.message);
    }
    return waiting;
  };
  const flush = () => {
    const run = tail.then(flushNow);
    tail = run.catch(() => {});
    return run;
  };

  return {
    /** @param {string} body @returns {Promise<Result>} */
    async add(body) {
      const memo = { id: newId(), body, createdAt: now() };
      if (body.length > MAX_BODY_LENGTH) {
        const message = "文字列が長すぎます。短く区切って入れてください。";
        onRejected(memo, message);
        return { kind: "rejected", message };
      }
      await put(memo);
      const waiting = await flush();
      // どちらにも無いのは、ログイン切れで送信が止まったときである。
      return settled.get(memo.id) ?? waiting.get(memo.id) ?? { kind: "login" };
    },
    flush,
    count: async () => (await load()).length,
  };
}
