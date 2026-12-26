"use client";

import { useCallback, useState } from "react";
import { useApp } from "@/components/app/app-provider";
import { BookmarkRow } from "@/components/app/library-row";
import { ListStatus } from "@/components/app/list-status";
import { PageTitle } from "@/components/app/page-title";
import { SortSelect } from "@/components/app/sort-select";
import { TagFilter } from "@/components/app/tag-filter";
import { WordFilter } from "@/components/app/word-filter";
import { usePagedList, type PageRequest } from "@/hooks/use-paged-list";
import { useUrlParams } from "@/hooks/use-url-params";
import { api } from "@/lib/api";
import { LIBRARY_SORTS, parseSort } from "@/lib/library";

/**
 * ブックマーク。メモから取り込んだ Web ページを並べる。行を押すと要約を読んで直せ、右のボタンでページを開く。
 * 絞り込みは ?q=<語>、?tag=<タグ> で、並びは ?sort=oldest か title で、リンクで開ける。並びを省くと新しい順になる。
 */
export function BookmarksView() {
  const { showError } = useApp();
  const { params, set } = useUrlParams();
  const q = params.get("q")?.trim() ?? "";
  const tag = params.get("tag");
  const sort = parseSort(params.get("sort"));
  const [changes, setChanges] = useState(0);

  const fetchPage = useCallback(
    async (request: PageRequest) => {
      const data = await api.listBookmarks({ q: q || undefined, tag: tag ?? undefined, sort, ...request });
      return { items: data.bookmarks, nextCursor: data.nextCursor };
    },
    [q, tag, sort],
  );
  const { items, hasMore, loadingMore, failed, reload, loadMore } = usePagedList(fetchPage, showError);

  const changed = () => {
    reload();
    setChanges((n) => n + 1);
  };
  const setWord = useCallback((word: string) => set({ q: word || null }), [set]);
  const filtered = q !== "" || tag !== null;

  return (
    <section aria-labelledby="bookmarks-title">
      <div className="mt-4 mb-2 flex items-center justify-between gap-3">
        <PageTitle className="my-0">
          <span id="bookmarks-title">ブックマーク</span>
        </PageTitle>
        <SortSelect id="bookmark-sort" label="ブックマークの並び" value={sort} onChange={(next) => set({ sort: next === "newest" ? null : next })} />
      </div>

      <WordFilter id="bookmark-word" label="ブックマークを語で絞り込む" placeholder="タイトルや要約の一部" value={q} onChange={setWord} />
      <TagFilter kind="bookmark" value={tag} onChange={(next) => set({ tag: next })} refresh={changes} />

      <ul aria-label="ブックマーク">
        {items?.map((bookmark) => (
          <BookmarkRow key={bookmark.id} bookmark={bookmark} onChanged={changed} />
        ))}
      </ul>
      <ListStatus
        count={items?.length ?? null}
        failed={failed}
        hasMore={hasMore}
        loadingMore={loadingMore}
        empty={
          filtered
            ? "この絞り込みに合うブックマークはありません。語やタグを変えてみてください。"
            : "ブックマークはまだありません。メモに入れた Web ページの URL が、取り込みの後でここに並びます。"
        }
        lead={LIBRARY_SORTS[sort].lead}
        onRetry={reload}
        onMore={loadMore}
      />
    </section>
  );
}
