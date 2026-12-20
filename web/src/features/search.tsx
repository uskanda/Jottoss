"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useApp } from "@/components/app/app-provider";
import { PageTitle, StatusText } from "@/components/app/page-title";
import { RestoreButton } from "@/components/app/restore-button";
import { StatusBadge, TaskRow } from "@/components/app/task-row";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { STATUS_LABEL, type Task } from "@jottoss/shared";

const DEBOUNCE_MS = 250;

/** 探す。寝かせや完了も含めて、タイトルの一部で探す。 */
export function SearchView() {
  const { loadProjects, showError } = useApp();
  const [q, setQ] = useState("");
  const [result, setResult] = useState<{ q: string; tasks: Task[] } | null>(null);
  const seq = useRef(0);

  const run = useCallback(
    async (text: string) => {
      const query = text.trim();
      const mine = ++seq.current;
      if (!query) return setResult(null);
      const [data] = await Promise.all([api.listTasks({ q: query }), loadProjects()]);
      if (mine === seq.current) setResult({ q: query, tasks: data.tasks }); // 後から打った語の結果を優先する
    },
    [loadProjects],
  );

  useEffect(() => {
    const timer = setTimeout(() => run(q).catch(showError), DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [q, run, showError]);

  const reload = () => run(q).catch(showError);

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
          タイトルで探す
        </label>
        <Input id="search-input" type="search" enterKeyHint="search" placeholder="タイトルの一部" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
      </form>
      <ul aria-label="見つかったタスク">
        {result?.tasks.map((task) => (
          <TaskRow
            key={task.id}
            task={task}
            onChanged={reload}
            badge={<StatusBadge>{STATUS_LABEL[task.status]}</StatusBadge>}
            trailing={task.status !== "active" ? <RestoreButton task={task} onRestored={reload} /> : null}
          />
        ))}
      </ul>
      <StatusText>
        {!result
          ? "寝かせや完了も含めて、タイトルで探します。"
          : result.tasks.length
            ? `${result.tasks.length}件`
            : `「${result.q}」を含むタスクはありません。`}
      </StatusText>
    </section>
  );
}
