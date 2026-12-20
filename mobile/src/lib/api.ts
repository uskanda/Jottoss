import { createApi, OFFLINE_MESSAGE, readReply, UiError, type Api, type Requester } from "@jottoss/shared";
import type { Connection } from "./connection";

export { UiError };

const TIMEOUT_MS = 15_000;

/**
 * Web 版はブラウザの Access のログインに頼るが、アプリはそれを持たない。
 * Access の Service Token をヘッダーで送り、CLI と同じ方法で通る。
 * 鍵が違うと Access はログイン画面（HTML）を返すので、JSON でなければ設定の誤りとして扱う。
 */
export function apiFor(connection: Connection): Api {
  const request: Requester = async <T,>(method: string, path: string, body?: unknown): Promise<T> => {
    const headers: Record<string, string> = { accept: "application/json" };
    if (connection.clientId && connection.clientSecret) {
      headers["CF-Access-Client-Id"] = connection.clientId;
      headers["CF-Access-Client-Secret"] = connection.clientSecret;
    }
    if (body !== undefined) headers["content-type"] = "application/json";
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    let res: Response;
    try {
      res = await fetch(`${connection.url}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
      });
    } catch {
      throw new UiError(OFFLINE_MESSAGE, { offline: true });
    } finally {
      clearTimeout(timer);
    }
    return readReply<T>(res, "Jottoss に入れませんでした。設定の Client ID と Client Secret を確かめてください。");
  };
  return createApi(request);
}
