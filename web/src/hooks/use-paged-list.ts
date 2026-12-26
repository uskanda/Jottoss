"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useForegroundRefresh } from "./use-foreground-refresh";

export type Page<T> = { items: T[]; nextCursor: string | null };
export type PageRequest = { cursor?: string; limit?: number };

/** サーバーが1回に返す件数の上限。 */
const MAX = 200;

/** 頭から count 件までを読む。1回で読み切れなければ続きも読む。count を省くと1回分を読む。 */
async function readPages<T>(fetchPage: (request: PageRequest) => Promise<Page<T>>, count?: number): Promise<Page<T>> {
  if (!count) return fetchPage({});
  let page = await fetchPage({ limit: Math.min(count, MAX) });
  while (page.nextCursor && page.items.length < count) {
    const next = await fetchPage({ cursor: page.nextCursor, limit: Math.min(count - page.items.length, MAX) });
    page = { items: [...page.items, ...next.items], nextCursor: next.nextCursor };
  }
  return page;
}

type Loaded<T> = Page<T> & { source: unknown };

/**
 * 続きを読める一覧。fetchPage が変わったら（絞り込みを変えたら）頭から読み直す。
 * fetchPage は useCallback で包み、絞り込みが同じ間は同じ関数にする。
 * 同じ絞り込みの読み込みは1つずつ行う。読み直しと続きの読み込みが重なると、行が抜けたり消えたりするためである。
 */
export function usePagedList<T>(fetchPage: (request: PageRequest) => Promise<Page<T>>, onError: (error: unknown) => void) {
  // どの絞り込みで読んだ結果かを一緒に持つ。絞り込みを変えた直後は、前の結果を出さずに読み込み中にする。
  const [loaded, setLoaded] = useState<Loaded<T> | null>(null);
  // 失敗した絞り込み（そのときの fetchPage）。関数をそのまま setState に渡すと更新の関数として呼ばれるので、包んで渡す。
  const [failed, setFailed] = useState<unknown>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  // 順番を待つ読み込みが、前の読み込みの結果を見るために持つ。
  const latest = useRef<Loaded<T> | null>(null);
  const queue = useRef<{ source: unknown; tail: Promise<void> }>({ source: null, tail: Promise.resolve() });

  /** 前の読み込みが済んでから read を行う。出しているものを受け取り、次に出すものを返す。null なら変えない。 */
  const enqueue = useCallback(
    (read: (now: Page<T> | null) => Promise<Page<T> | null>): Promise<void> => {
      const isCurrent = () => queue.current.source === fetchPage;
      const run = async () => {
        if (!isCurrent()) return;
        const now = latest.current?.source === fetchPage ? latest.current : null;
        let page: Page<T> | null;
        try {
          page = await read(now);
        } catch (error) {
          if (!isCurrent()) return; // 読んでいる間に絞り込みが変わったら捨てる
          setFailed(() => fetchPage);
          throw error;
        }
        if (!page || !isCurrent()) return;
        latest.current = { ...page, source: fetchPage };
        setLoaded(latest.current);
        setFailed(null);
      };
      const result = queue.current.tail.then(run);
      queue.current.tail = result.catch(() => {});
      return result;
    },
    [fetchPage],
  );

  /** 出していた件数まで読み直す。続きを読んでいても、見ていた位置を失わないためである。 */
  const refresh = useCallback(() => enqueue((now) => readPages(fetchPage, now?.items.length)), [enqueue, fetchPage]);
  /** 直したり消したりした後に読み直す。 */
  const reload = useCallback(() => {
    refresh().catch(onError);
  }, [refresh, onError]);

  useEffect(() => {
    queue.current = { source: fetchPage, tail: Promise.resolve() }; // 前の絞り込みの読み込みは待たない
    reload();
  }, [fetchPage, reload]);
  useForegroundRefresh(refresh, onError);

  const loadMore = useCallback(() => {
    setLoadingMore(true);
    enqueue(async (now) => {
      if (!now?.nextCursor) return null;
      const next = await fetchPage({ cursor: now.nextCursor });
      return { items: [...now.items, ...next.items], nextCursor: next.nextCursor };
    })
      .catch(onError)
      .finally(() => setLoadingMore(false));
  }, [enqueue, fetchPage, onError]);

  const page = loaded?.source === fetchPage ? loaded : null;
  return {
    /** 読み込み中は null。 */
    items: page?.items ?? null,
    hasMore: page !== null && page.nextCursor !== null,
    loadingMore,
    /** 最初の読み込みに失敗した。reload でやり直せる。 */
    failed: page === null && failed === fetchPage,
    reload,
    loadMore,
  };
}
