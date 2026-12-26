/** 画面を離れてからこの時間が過ぎて戻ったら、読み直す。 */
export const AWAY_MS = 60_000;
/** 戻った直後は、まだ通信できないことがある。少し待ってからやり直す間隔と回数。 */
const RETRY_MS = 5_000;
const MAX_RETRIES = 3;

type Options = {
  /** document。テストでは代わりのものを渡す。 */
  page: EventTarget & { readonly visibilityState: string };
  /** window。 */
  win: EventTarget;
  /** document.hasFocus。見えていても、ほかのウィンドウを使っていれば離れているとみなす。 */
  hasFocus?: () => boolean;
  now?: () => number;
  refresh: () => Promise<void>;
  /** 通信できないなど、後でやり直せば直る失敗か。 */
  retryLater: (error: unknown) => boolean;
  onError: (error: unknown) => void;
  retryMs?: number;
};

/**
 * 画面が前に戻ったことを見張り、AWAY_MS 以上離れていたら refresh を呼ぶ。見張りをやめる関数を返す。
 * 「離れた」は、画面が隠れたときと、見えたままほかのウィンドウに移ったときの両方を指す。
 * 本人が頼んだ読み込みではないので、後で直る失敗は知らせず、少し待った後、つながったとき、次に戻ったときにやり直す。
 */
export function watchForeground({
  page,
  win,
  hasFocus = () => true,
  now = Date.now,
  refresh,
  retryLater,
  onError,
  retryMs = RETRY_MS,
}: Options): () => void {
  const isAway = () => page.visibilityState !== "visible" || !hasFocus();
  let leftAt = isAway() ? now() : null;
  let due = false; // 読み直しがまだ済んでいない
  let retries = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const run = () => {
    if (!due || page.visibilityState !== "visible") return;
    due = false;
    clearTimeout(timer);
    refresh().catch((error: unknown) => {
      if (!retryLater(error)) return onError(error);
      due = true;
      if (retries >= MAX_RETRIES) return;
      retries++;
      clearTimeout(timer);
      timer = setTimeout(run, retryMs);
    });
  };
  const leave = () => {
    leftAt ??= now();
  };
  const back = () => {
    if (page.visibilityState !== "visible") return;
    if (leftAt !== null && now() - leftAt >= AWAY_MS) {
      due = true;
      retries = 0;
    }
    leftAt = isAway() ? now() : null;
    run();
  };
  const onVisibility = () => (page.visibilityState === "visible" ? back() : leave());

  page.addEventListener("visibilitychange", onVisibility);
  win.addEventListener("blur", leave);
  win.addEventListener("focus", back);
  win.addEventListener("pageshow", back); // 「戻る」でそのまま復元された画面
  win.addEventListener("online", run);
  return () => {
    due = false;
    retries = MAX_RETRIES; // 読んでいる途中のものが失敗しても、やり直さない
    clearTimeout(timer);
    page.removeEventListener("visibilitychange", onVisibility);
    win.removeEventListener("blur", leave);
    win.removeEventListener("focus", back);
    win.removeEventListener("pageshow", back);
    win.removeEventListener("online", run);
  };
}
