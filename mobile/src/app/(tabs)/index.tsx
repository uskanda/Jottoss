import type { NewTask, Task } from "@jottoss/shared";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useRef, useState, useSyncExternalStore } from "react";
import { Text, View } from "react-native";
import { useApp } from "@/components/app-provider";
import { Screen } from "@/components/screen";
import { CheckButton, TaskRow } from "@/components/task-row";
import { Badge, Button, Chip, Input, StatusText, styles } from "@/components/ui";
import { UiError } from "@/lib/api";
import { taskId } from "@/lib/ids";
import { onOutboxChange, readOutbox, writeOutbox } from "@/lib/outbox";
import { useColors } from "@/lib/theme";

// タグの提案は、投入の応答の後でサーバーが作る。少し待ってから読み直し、届いていれば行を差し替える。
const SUGGESTION_CHECKS_MS = [3000, 8000];

/** 今やる。プロジェクトで絞り込むときは ?project=<id> か ?project=none。 */
export default function HomeScreen() {
  const c = useColors();
  const { api, projects, loadProjects, setDormantCount, showError, toast, outboxSent } = useApp();
  const project = useLocalSearchParams<{ project?: string }>().project ?? null;
  const [tasks, setTasks] = useState<Task[] | null>(null);
  const [pending, setPending] = useState<NewTask[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [leaving, setLeaving] = useState<Set<string>>(new Set());
  const outbox = useSyncExternalStore(onOutboxChange, readOutbox);
  const focused = useRef(true);

  const load = useCallback(async () => {
    try {
      const [data] = await Promise.all([api.listTasks(project ? { status: "active", project } : {}), loadProjects()]);
      setTasks(data.tasks);
      setDormantCount(data.dormant_count);
    } catch (e) {
      showError(e);
    }
  }, [api, project, loadProjects, setDormantCount, showError]);

  // 画面に戻るたび、送信待ちを送れたとき（outboxSent が増えたとき）に読み直す。
  useFocusEffect(
    useCallback(() => {
      focused.current = true;
      void load();
      return () => {
        focused.current = false;
      };
    }, [load, outboxSent]),
  );

  const replaceTask = (task: Task) => setTasks((list) => list?.map((t) => (t.id === task.id ? task : t)) ?? null);

  const watchSuggestions = async (task: Task) => {
    if (task.tags.length > 0) return;
    for (const delay of SUGGESTION_CHECKS_MS) {
      await new Promise((resolve) => setTimeout(resolve, delay));
      if (!focused.current) return;
      const latest = await api.getTask(task.id).catch(() => null);
      if (latest?.task.suggested_tags.length) {
        if (latest.task.status === "active") replaceTask(latest.task);
        return;
      }
    }
  };

  const capture = async (title: string): Promise<boolean> => {
    // id は端末で決める。応答を受け取れずに送り直しても、サーバーは同じ1件として扱う。
    const body: NewTask = { id: taskId(), title, project_id: project && project !== "none" ? project : null };
    setPending((p) => [body, ...p]);
    try {
      const { task } = await api.createTask(body);
      setTasks((list) => [task, ...(list ?? [])]);
      void watchSuggestions(task);
      return true;
    } catch (e) {
      if (e instanceof UiError && e.offline) {
        writeOutbox([...readOutbox(), body]);
        toast("通信できないので端末に置きました。つながったら送ります");
        return true;
      }
      showError(e);
      return false;
    } finally {
      setPending((p) => p.filter((x) => x.id !== body.id));
    }
  };

  const complete = async (task: Task) => {
    setLeaving((s) => new Set(s).add(task.id));
    try {
      await api.updateTask(task.id, { status: "done" });
      setTimeout(() => setTasks((list) => list?.filter((t) => t.id !== task.id) ?? null), 300);
      toast("完了にしました", {
        label: "元に戻す",
        onPress: () => {
          api.updateTask(task.id, { status: "active" }).then(load, showError);
        },
      });
    } catch (e) {
      showError(e);
    } finally {
      setTimeout(() => setLeaving((s) => {
        const next = new Set(s);
        next.delete(task.id);
        return next;
      }), 300);
    }
  };

  const activeProjects = projects.filter((p) => p.status === "active");
  const waiting = [...pending, ...outbox];
  const empty = tasks !== null && tasks.length === 0 && waiting.length === 0;

  return (
    <Screen
      refreshing={refreshing}
      onRefresh={() => {
        setRefreshing(true);
        load().finally(() => setRefreshing(false));
      }}
    >
      <CaptureForm onCapture={capture} />

      {activeProjects.length > 0 && (
        <View accessibilityLabel="プロジェクトで絞り込む" style={[styles.wrap, { paddingBottom: 8 }]}>
          {[{ id: null, name: "すべて" }, ...activeProjects, { id: "none", name: "未分類" }].map((choice) => (
            <Chip key={choice.id ?? "all"} pressed={choice.id === project} onPress={() => router.setParams({ project: choice.id ?? undefined })}>
              {choice.name}
            </Chip>
          ))}
        </View>
      )}

      {waiting.map((item) => (
        <View key={item.id} style={[styles.row, { minHeight: 44, borderBottomWidth: 1, borderBottomColor: c.border }]}>
          <View style={{ width: 44 }} />
          <Text style={[styles.body, { color: c.mutedForeground, paddingHorizontal: 8, paddingVertical: 8, flex: 1 }]}>
            {outbox.includes(item) && <Badge>送信待ち</Badge>}
            {item.title}
          </Text>
        </View>
      ))}
      {tasks?.map((task) => (
        <TaskRow
          key={task.id}
          task={task}
          leaving={leaving.has(task.id)}
          onChanged={load}
          leading={<CheckButton title={task.title} disabled={leaving.has(task.id)} onPress={() => complete(task)} />}
        />
      ))}
      <StatusText>
        {tasks === null
          ? "読み込み中…"
          : empty
            ? project
              ? "ここに今やるものはありません。"
              : "今やるものはありません。思いついたら1行で入れてください。"
            : null}
      </StatusText>
    </Screen>
  );
}

function CaptureForm({ onCapture }: { onCapture: (title: string) => Promise<boolean> }) {
  const [value, setValue] = useState("");
  const submit = async () => {
    const title = value.trim();
    if (!title) return;
    setValue("");
    // 入れた文字を失わない。受け付けられなかったときは入力欄に戻す。
    if (!(await onCapture(title))) setValue((now) => now || title);
  };
  return (
    <View style={[styles.row, { gap: 8, marginVertical: 12 }]}>
      <Input
        accessibilityLabel="タスクを1行で入れる"
        value={value}
        onChangeText={setValue}
        onSubmitEditing={submit}
        submitBehavior="submit"
        returnKeyType="done"
        placeholder="思いついたことを1行で"
        maxLength={500}
        style={{ flex: 1 }}
      />
      <Button onPress={submit}>入れる</Button>
    </View>
  );
}
