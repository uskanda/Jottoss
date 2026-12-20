import type { Task } from "@jottoss/shared";
import { useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { useApp } from "@/components/app-provider";
import { RestoreButton } from "@/components/restore-button";
import { Screen } from "@/components/screen";
import { TaskRow } from "@/components/task-row";
import { Muted, StatusText } from "@/components/ui";

export default function DormantScreen() {
  const { api, loadProjects, setDormantCount, showError } = useApp();
  const [tasks, setTasks] = useState<Task[] | null>(null);

  const load = useCallback(() => {
    Promise.all([api.listTasks({ status: "dormant" }), loadProjects()]).then(([data]) => {
      setTasks(data.tasks);
      setDormantCount(data.dormant_count);
    }, showError);
  }, [api, loadProjects, setDormantCount, showError]);

  useFocusEffect(load);

  return (
    <Screen>
      <Muted style={{ marginVertical: 12 }}>
        7日間触らなかったものを、ここに移しています。消えたわけではありません。週次レビューで少しずつ見直します。
      </Muted>
      {tasks?.map((task) => (
        <TaskRow
          key={task.id}
          task={task}
          onChanged={load}
          trailing={
            <RestoreButton
              task={task}
              onRestored={() => {
                setDormantCount((n) => Math.max(0, n - 1));
                setTasks((list) => list?.filter((t) => t.id !== task.id) ?? null);
              }}
            />
          }
        />
      ))}
      <StatusText>{tasks === null ? "読み込み中…" : tasks.length === 0 ? "寝かせているものはありません。" : null}</StatusText>
    </Screen>
  );
}
