import { STATUS_LABEL, type Task } from "@jottoss/shared";
import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { useApp } from "@/components/app-provider";
import { RestoreButton } from "@/components/restore-button";
import { Screen } from "@/components/screen";
import { TaskRow } from "@/components/task-row";
import { Badge, Input, PageTitle, StatusText } from "@/components/ui";

const DEBOUNCE_MS = 250;

/** 探す。寝かせや完了も含めて、タイトルの一部で探す。 */
export default function SearchScreen() {
  const { api, loadProjects, showError } = useApp();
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
    [api, loadProjects],
  );

  useEffect(() => {
    const timer = setTimeout(() => run(q).catch(showError), DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [q, run, showError]);

  const reload = useCallback(() => void run(q).catch(showError), [q, run, showError]);
  useFocusEffect(reload);

  return (
    <Screen>
      <PageTitle>探す</PageTitle>
      <Input
        accessibilityLabel="タイトルで探す"
        value={q}
        onChangeText={setQ}
        placeholder="タイトルの一部"
        returnKeyType="search"
        onSubmitEditing={reload}
        style={{ marginVertical: 12 }}
      />
      {result?.tasks.map((task) => (
        <TaskRow
          key={task.id}
          task={task}
          onChanged={reload}
          badge={<Badge>{STATUS_LABEL[task.status]}</Badge>}
          trailing={task.status !== "active" ? <RestoreButton task={task} onRestored={reload} /> : null}
        />
      ))}
      <StatusText>
        {!result
          ? "寝かせや完了も含めて、タイトルで探します。"
          : result.tasks.length
            ? `${result.tasks.length}件`
            : `「${result.q}」を含むタスクはありません。`}
      </StatusText>
    </Screen>
  );
}
