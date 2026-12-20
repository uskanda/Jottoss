import { createApi, OFFLINE_MESSAGE, readReply, UiError, type Requester } from "@jottoss/shared";

export { UiError };
export type { TaskQuery } from "@jottoss/shared";

/**
 * API を呼ぶ。Access のログインが切れていると、JSON ではなくログイン画面へのリダイレクトが返る。
 * リダイレクトを追わずに受け、JSON でなければログイン切れとして扱う。
 */
export const request: Requester = async <T,>(method: string, path: string, body?: unknown): Promise<T> => {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      headers: body === undefined ? {} : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: "manual",
    });
  } catch {
    throw new UiError(OFFLINE_MESSAGE, { offline: true });
  }
  return readReply<T>(res, "ログインが切れたようです。再読み込みしてください。");
};

export const api = createApi(request);
