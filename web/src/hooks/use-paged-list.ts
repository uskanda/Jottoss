"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export type Page<T> = { items: T[]; nextCursor: string | null };
export type PageRequest = { cursor?: string; limit?: number };

/** サーバーが1回に返す件数の上限。 */
const MAX = 200;

/**
 * 続きを読める一覧。fetchPage が変わったら（絞り込みを変えたら）頭から読み直す。
 * fetchPage は useCallback で包み、絞り込みが同じ間は同じ関数にする。
 */
export function usePagedList<T>(fetchPage: (request: PageRequest) => Promise<Page<T>>, onError: (error: unknown) => void) {
  // どの絞り込みで読んだ結果かを一緒に持つ。絞り込みを変えた直後は、前の結果を出さずに読み込み中にする。
  const [loaded, setLoaded] = useState<(Page<T> & { source: unknown }) | null>(null);
  // 失敗した絞り込み（そのときの fetchPage）。関数をそのまま setState に渡すと更新の関数として呼ばれるので、包んで渡す。
  const [failed, setFailed] = useState<unknown>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const seq = useRef(0);

  const load = useCallback(
    (limit?: number) => {
      const mine = ++seq.current;
      fetchPage(limit ? { limit } : {}).then(
        (page) => {
          if (mine !== seq.current) return; // 後から頼んだ分を優先する
          setLoaded({ ...page, source: fetchPage });
          setFailed(null);
        },
        (error: unknown) => {
          if (mine !== seq.current) return;
          setFailed(() => fetchPage);
          onError(error);
        },
      );
    },
    [fetchPage, onError],
  );

  useEffect(() => load(), [load]);

  const page = loaded?.source === fetchPage ? loaded : null;
  const shown = page?.items.length ?? 0;
  const cursor = page?.nextCursor ?? null;

  /** 直したり消したりした後に読み直す。続きを読んでいたら、出していた件数まで読む。 */
  const reload = useCallback(() => load(shown ? Math.min(shown, MAX) : undefined), [load, shown]);

  const loadMore = useCallback(() => {
    if (!cursor) return;
    const mine = seq.current;
    setLoadingMore(true);
    fetchPage({ cursor })
      .then((next) => {
        if (mine !== seq.current) return; // 読んでいる間に絞り込みが変わったら捨てる
        setLoaded((now) => now && { source: fetchPage, items: [...now.items, ...next.items], nextCursor: next.nextCursor });
      }, onError)
      .finally(() => setLoadingMore(false));
  }, [cursor, fetchPage, onError]);

  return {
    /** 読み込み中は null。 */
    items: page?.items ?? null,
    hasMore: cursor !== null,
    loadingMore,
    /** 最初の読み込みに失敗した。reload でやり直せる。 */
    failed: page === null && failed === fetchPage,
    reload,
    loadMore,
  };
}
