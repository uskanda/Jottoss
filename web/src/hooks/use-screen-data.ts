"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createReadOrder } from "@/lib/read-order";
import { useForegroundRefresh } from "./use-foreground-refresh";

/**
 * 画面の中身を読む。開いたときと、しばらく離れてから戻ったときに読み、load で読み直せる。
 * read は useCallback で包み、サーバーから読んで、画面に当てる関数を返す。
 * 読み直しは本人の操作と重なるので、次の2つを守る。
 * - 絞り込み（read）を変えた後に、前の絞り込みの結果を当てない。新しい結果の後に、古い結果を当てない。
 * - 読んでいる間に画面の側で中身を変えたら（changed を呼んだら）、その結果は古いので読み直す。
 */
export function useScreenData(read: () => Promise<() => void>, onError: (error: unknown) => void) {
  const [order] = useState(createReadOrder);
  const changes = useRef(0);

  const refresh = useCallback(async () => {
    const turn = order.start();
    for (;;) {
      const before = changes.current;
      let apply: () => void;
      try {
        apply = await read();
      } catch (e) {
        if (turn.isStale()) return;
        throw e;
      }
      if (turn.isStale()) return;
      if (before !== changes.current) continue;
      if (turn.apply()) apply();
      return;
    }
  }, [read, order]);

  const load = useCallback(() => {
    refresh().catch(onError);
  }, [refresh, onError]);
  const changed = useCallback(() => {
    changes.current++;
  }, []);

  useEffect(() => {
    order.reset();
    load();
  }, [order, load]);
  useForegroundRefresh(refresh, onError);

  return { load, changed };
}
