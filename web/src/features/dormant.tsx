"use client";

import { useCallback, useEffect, useState } from "react";
import { useApp } from "@/components/app/app-provider";
import { PageTitle, StatusText } from "@/components/app/page-title";
import { RestoreButton } from "@/components/app/restore-button";
import { TaskRow } from "@/components/app/task-row";
import { useLeaving } from "@/hooks/use-leaving";
import { api } from "@/lib/api";
import type { Task } from "@jottoss/shared";

export function DormantView() {
  const { loadProjects, setDormantCount, showError } = useApp();
  const [tasks, setTasks] = useState<Task[] | null>(null);
  const { leaving, start, cancel, finish } = useLeaving();

  const load = useCallback(() => {
    Promise.all([api.listTasks({ status: "dormant" }), loadProjects()]).then(([data]) => {
      setTasks(data.tasks);
      setDormantCount(data.dormant_count);
    }, showError);
  }, [loadProjects, setDormantCount, showError]);

  useEffect(load, [load]);

  return (
    <section aria-labelledby="dormant-title">
      <PageTitle>
        <span id="dormant-title">寝かせ</span>
      </PageTitle>
      <p className="text-muted-foreground">
        7日間触らなかったものを、ここに移しています。消えたわけではありません。週次レビューで少しずつ見直します。
      </p>
      <ul aria-label="寝かせ" className="mt-2">
        {tasks?.map((task) => (
          <TaskRow
            key={task.id}
            task={task}
            leaving={leaving.has(task.id)}
            onChanged={load}
            trailing={
              <RestoreButton
                task={task}
                onStart={() => start(task.id)}
                onFailed={() => cancel(task.id)}
                onRestored={() => {
                  setDormantCount((n) => Math.max(0, n - 1));
                  finish(() => setTasks((list) => list?.filter((t) => t.id !== task.id) ?? null));
                }}
              />
            }
          />
        ))}
      </ul>
      <StatusText>{tasks === null ? "読み込み中…" : tasks.length === 0 ? "寝かせているものはありません。" : null}</StatusText>
    </section>
  );
}
