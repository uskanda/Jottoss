"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useApp } from "@/components/app/app-provider";
import { MemoRow } from "@/components/app/memo-row";
import { PageTitle, StatusText } from "@/components/app/page-title";
import { RestoreButton } from "@/components/app/restore-button";
import { StatusBadge, TaskRow } from "@/components/app/task-row";
import { ToggleChip } from "@/components/app/toggle-chip";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { STATUS_LABEL, type Memo, type Task } from "@/lib/types";

const DEBOUNCE_MS = 250;

type Kind = "task" | "memo";
const KINDS: { kind: Kind | null; label: string }[] = [
  { kind: null, label: "すべて" },
  { kind: "task", label: "ToDo" },
  { kind: "memo", label: "メモ" },
];

type Hit = { kind: "task"; at: number; task: Task } | { kind: "memo"; at: number; memo: Memo };

/**
 * 探す。タスクはタイトル、メモは本文の一部で、状態に関係なく探す。新しい順に並べる。
 * 種類の絞り込みは ?kind=task か ?kind=memo で、リンクで開ける。
 */
export function SearchView() {
  const { loadProjects, showError } = useApp();
  const router = useRouter();
  const pathname = usePathname();
  const kindParam = useSearchParams().get("kind");
  const kind: Kind | null = kindParam === "task" || kindParam === "memo" ? kindParam : null;
  const [q, setQ] = useState("");
  const [result, setResult] = useState<{ q: string; hits: Hit[] } | null>(null);
  const seq = useRef(0);

  const run = useCallback(
    async (text: string) => {
      const query = text.trim();
      const mine = ++seq.current;
      if (!query) return setResult(null);
      const [data] = await Promise.all([api.search(query), loadProjects()]);
      const hits: Hit[] = [
        ...data.tasks.map((task) => ({ kind: "task" as const, at: Date.parse(task.created_at), task })),
        ...data.memos.map((memo) => ({ kind: "memo" as const, at: memo.createdAt, memo })),
      ].sort((a, b) => b.at - a.at);
      if (mine === seq.current) setResult({ q: query, hits }); // 後から打った語の結果を優先する
    },
    [loadProjects],
  );

  useEffect(() => {
    const timer = setTimeout(() => run(q).catch(showError), DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [q, run, showError]);

  const reload = () => run(q).catch(showError);
  const setKind = (next: Kind | null) => router.replace(next ? `${pathname}?kind=${next}` : pathname);
  const hits = result?.hits.filter((h) => !kind || h.kind === kind) ?? null;
  const noun = kind === "task" ? "タスク" : kind === "memo" ? "メモ" : "タスクやメモ";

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
          タスクとメモを探す
        </label>
        <Input
          id="search-input"
          type="search"
          enterKeyHint="search"
          placeholder="タイトルやメモの一部"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          autoFocus
        />
      </form>
      <div role="group" aria-label="種類で絞り込む" className="flex flex-wrap gap-2 pb-2">
        {KINDS.map((choice) => (
          <ToggleChip key={choice.label} pressed={choice.kind === kind} onClick={() => setKind(choice.kind)}>
            {choice.label}
          </ToggleChip>
        ))}
      </div>
      <ul aria-label="見つかったもの">
        {hits?.map((hit) =>
          hit.kind === "task" ? (
            <TaskRow
              key={`t-${hit.task.id}`}
              task={hit.task}
              onChanged={reload}
              badge={<StatusBadge>ToDo・{STATUS_LABEL[hit.task.status]}</StatusBadge>}
              trailing={hit.task.status !== "active" ? <RestoreButton task={hit.task} onRestored={reload} /> : null}
            />
          ) : (
            <MemoRow
              key={`m-${hit.memo.id}`}
              memo={hit.memo}
              onChanged={reload}
              badge={<StatusBadge>メモ・{hit.memo.archivedAt != null ? "アーカイブ" : "Inbox"}</StatusBadge>}
            />
          ),
        )}
      </ul>
      <StatusText>
        {!result || !hits
          ? "寝かせや完了のタスク、アーカイブしたメモも含めて探します。"
          : hits.length
            ? `${hits.length}件`
            : `「${result.q}」を含む${noun}はありません。`}
      </StatusText>
    </section>
  );
}
