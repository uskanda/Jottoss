"use client";

import { useCallback, useState } from "react";
import { useApp } from "@/components/app/app-provider";
import { ListStatus } from "@/components/app/list-status";
import { MediaTile } from "@/components/app/media-tile";
import { PageTitle } from "@/components/app/page-title";
import { SortSelect } from "@/components/app/sort-select";
import { TagFilter } from "@/components/app/tag-filter";
import { ToggleChip } from "@/components/app/toggle-chip";
import { WordFilter } from "@/components/app/word-filter";
import { usePagedList, type PageRequest } from "@/hooks/use-paged-list";
import { useUrlParams } from "@/hooks/use-url-params";
import { api } from "@/lib/api";
import { LIBRARY_SORTS, MEDIA_KIND_LABEL, parseSort } from "@/lib/library";
import type { MediaKind } from "@/lib/types";

const KINDS: { kind: MediaKind | null; label: string }[] = [
  { kind: null, label: "すべて" },
  { kind: "image", label: MEDIA_KIND_LABEL.image },
  { kind: "video", label: MEDIA_KIND_LABEL.video },
];

/**
 * メディア。メモから取り込んだ画像と動画を、正方形のタイルで並べる。押すと大きく見て、直せる。
 * 絞り込みは ?q=<語>、?kind=image か video、?tag=<タグ> で、並びは ?sort=oldest か title で、リンクで開ける。
 * 並びを省くと新しい順になる。
 */
export function MediaView() {
  const { showError } = useApp();
  const { params, set } = useUrlParams();
  const q = params.get("q")?.trim() ?? "";
  const tag = params.get("tag");
  const kindParam = params.get("kind");
  const kind: MediaKind | null = kindParam === "image" || kindParam === "video" ? kindParam : null;
  const sort = parseSort(params.get("sort"));
  const [changes, setChanges] = useState(0);

  const fetchPage = useCallback(
    async (request: PageRequest) => {
      const data = await api.listMedia({ q: q || undefined, tag: tag ?? undefined, kind: kind ?? undefined, sort, ...request });
      return { items: data.media, nextCursor: data.nextCursor };
    },
    [q, tag, kind, sort],
  );
  const { items, hasMore, loadingMore, failed, reload, loadMore } = usePagedList(fetchPage, showError);

  const changed = () => {
    reload();
    setChanges((n) => n + 1);
  };
  const setWord = useCallback((word: string) => set({ q: word || null }), [set]);
  const filtered = q !== "" || tag !== null || kind !== null;

  return (
    <section aria-labelledby="media-title">
      <div className="mt-4 mb-2 flex items-center justify-between gap-3">
        <PageTitle className="my-0">
          <span id="media-title">メディア</span>
        </PageTitle>
        <SortSelect id="media-sort" label="メディアの並び" value={sort} onChange={(next) => set({ sort: next === "newest" ? null : next })} />
      </div>

      <WordFilter id="media-word" label="メディアを語で絞り込む" placeholder="タイトルや補足文の一部" value={q} onChange={setWord} />

      <TagFilter kind="media" value={tag} onChange={(next) => set({ tag: next })} refresh={changes}>
        <div role="group" aria-label="種類で絞り込む" className="flex flex-wrap gap-2">
          {KINDS.map((choice) => (
            <ToggleChip key={choice.label} pressed={choice.kind === kind} onClick={() => set({ kind: choice.kind })}>
              {choice.label}
            </ToggleChip>
          ))}
        </div>
      </TagFilter>

      {items && items.length > 0 && (
        <ul aria-label="メディア" className="grid grid-cols-3 gap-1.5 pt-1 sm:grid-cols-4">
          {items.map((media) => (
            <li key={media.id}>
              <MediaTile media={media} onChanged={changed} />
            </li>
          ))}
        </ul>
      )}
      <ListStatus
        count={items?.length ?? null}
        failed={failed}
        hasMore={hasMore}
        loadingMore={loadingMore}
        empty={
          filtered
            ? "この絞り込みに合うメディアはありません。語やタグを変えてみてください。"
            : "メディアはまだありません。メモに入れた画像や動画が、取り込みの後でここに並びます。"
        }
        lead={LIBRARY_SORTS[sort].lead}
        onRetry={reload}
        onMore={loadMore}
      />
    </section>
  );
}
