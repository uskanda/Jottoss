"use client";

import { useEffect, useEffectEvent } from "react";
import { UiError } from "@/lib/api";
import { watchForeground } from "@/lib/foreground";

/**
 * しばらく離れていた画面が前に戻ったら、refresh で読み直す。
 * refresh は、出しているものを残したまま読み、失敗したら reject する。
 */
export function useForegroundRefresh(refresh: () => Promise<void>, onError: (error: unknown) => void) {
  const latestRefresh = useEffectEvent(refresh);
  const latestOnError = useEffectEvent(onError);
  useEffect(
    () =>
      watchForeground({
        page: document,
        win: window,
        hasFocus: () => document.hasFocus(),
        refresh: () => latestRefresh(),
        retryLater: (e) => e instanceof UiError && e.offline,
        onError: (e) => latestOnError(e),
      }),
    [],
  );
}
