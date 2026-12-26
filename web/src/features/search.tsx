"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useApp } from "@/components/app/app-provider";
import { BookmarkRow, MediaRow } from "@/components/app/library-row";
import { MemoRow } from "@/components/app/memo-row";
import { PageTitle, StatusText } from "@/components/app/page-title";
import { RestoreButton } from "@/components/app/restore-button";
import { StatusBadge, TaskRow } from "@/components/app/task-row";
import { ToggleChip } from "@/components/app/toggle-chip";
import { Input } from "@/components/ui/input";
import { useForegroundRefresh } from "@/hooks/use-foreground-refresh";
import { api } from "@/lib/api";
import { createReadOrder } from "@/lib/read-order";
import { STATUS_LABEL, type Bookmark, type Media, type Memo, type Task } from "@/lib/types";

const DEBOUNCE_MS = 250;

const KINDS = [
  { kind: null, label: "すべて", noun: "もの" },
  { kind: "task", label: "ToDo", noun: "タスク" },
  { kind: "memo", label: "メモ", noun: "メモ" },
  { kind: "media", label: "メディア", noun: "メディア" },
  { kind: "bookmark", label: "ブックマーク", noun: "ブックマーク" },
] as const;
type Kind = NonNullable<(typeof KINDS)[number]["kind"]>;

type Hit =
  | { kind: "task"; at: number; task: Task }
  | { kind: "memo"; at: number; memo: Memo }
  | { kind: "media"; at: number; media: Media }
  | { kind: "bookmark"; at: number; bookmark: Bookmark };

/**
 * 探す。タスクはタイトル、メモは本文、メディアとブックマークはタイトル・要約・補足文・URL の一部で、状態に関係なく探す。新しい順に並べる。
 * 種類の絞り込みは ?kind=task、memo、media、bookmark で、リンクで開ける。
 */
export function SearchView() {
  const { loadProjects, showError } = useApp();
  const router = useRouter();
  const pathname = usePathname();
  const kindParam = useSearchParams().get("kind");
  const choice = KINDS.find((k) => k.kind === kindParam) ?? KINDS[0];
  const kind: Kind | null = choice.kind;
  const [q, setQ] = useState("");
  const [result, setResult] = useState<{ q: string; hits: Hit[] } | null>(null);
  const [order] = useState(createReadOrder);
  const lastQuery = useRef("");

  const run = useCallback(
    async (text: string) => {
      const query = text.trim();
      if (query !== lastQuery.current) order.reset(); // 前の語の結果は当てない
      lastQuery.current = query;
      if (!query) return setResult(null);
      const turn = order.start();
      const [data] = await Promise.all([api.search(query), loadProjects()]).catch((e: unknown) => {
        if (turn.isStale()) return [null];
        throw e;
      });
      if (!data) return;
      const hits: Hit[] = [
        ...data.tasks.map((task) => ({ kind: "task" as const, at: Date.parse(task.created_at), task })),
        ...data.memos.map((memo) => ({ kind: "memo" as const, at: memo.createdAt, memo })),
        ...data.media.map((media) => ({ kind: "media" as const, at: media.createdAt, media })),
        ...data.bookmarks.map((bookmark) => ({ kind: "bookmark" as const, at: bookmark.createdAt, bookmark })),
      ].sort((a, b) => b.at - a.at);
      if (turn.apply()) setResult({ q: query, hits });
    },
    [loadProjects, order],
  );

  useEffect(() => {
    const timer = setTimeout(() => run(q).catch(showError), DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [q, run, showError]);

  const reload = () => run(q).catch(showError);
  useForegroundRefresh(() => run(q), showError);
  const setKind = (next: Kind | null) => router.replace(next ? `${pathname}?kind=${next}` : pathname);
  const hits = result?.hits.filter((h) => !kind || h.kind === kind) ?? null;

  return (
    <section aria-labelledby="search-title">
      <PageTitle>
        <span id="search-title">探す</span>
      </PageTitle>
      <form
        role="search"
        className="my-3"
        onSubmit={(e) => {
          e.preventDefault();
          reload();
        }}
      >
        <label htmlFor="search-input" className="sr-only">
          タスク・メモ・メディア・ブックマークを探す
        </label>
        <Input
          id="search-input"
          type="search"
          enterKeyHint="search"
          placeholder="タイトルや本文の一部"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          autoFocus
        />
      </form>
      <div role="group" aria-label="種類で絞り込む" className="flex flex-wrap gap-2 pb-2">
        {KINDS.map((k) => (
          <ToggleChip key={k.label} pressed={k.kind === kind} onClick={() => setKind(k.kind)}>
            {k.label}
          </ToggleChip>
        ))}
      </div>
      <ul aria-label="見つかったもの">
        {hits?.map((hit) => {
          switch (hit.kind) {
            case "task":
              return (
                <TaskRow
                  key={`t-${hit.task.id}`}
                  task={hit.task}
                  onChanged={reload}
                  badge={<StatusBadge>ToDo・{STATUS_LABEL[hit.task.status]}</StatusBadge>}
                  trailing={hit.task.status !== "active" ? <RestoreButton task={hit.task} onRestored={reload} /> : null}
                />
              );
            case "memo":
              return (
                <MemoRow
                  key={`m-${hit.memo.id}`}
                  memo={hit.memo}
                  onChanged={reload}
                  badge={<StatusBadge>{hit.memo.archivedAt != null ? "メモ・アーカイブ" : "メモ"}</StatusBadge>}
                />
              );
            case "media":
              return <MediaRow key={`i-${hit.media.id}`} media={hit.media} onChanged={reload} badge={<StatusBadge>メディア</StatusBadge>} />;
            case "bookmark":
              return (
                <BookmarkRow
                  key={`b-${hit.bookmark.id}`}
                  bookmark={hit.bookmark}
                  onChanged={reload}
                  badge={<StatusBadge>ブックマーク</StatusBadge>}
                />
              );
          }
        })}
      </ul>
      <StatusText>
        {!result || !hits
          ? "寝かせや完了のタスク、アーカイブしたメモ、メディア、ブックマークも含めて探します。"
          : hits.length
            ? `${hits.length}件`
            : `「${result.q}」を含む${choice.noun}はありません。`}
      </StatusText>
    </section>
  );
}
