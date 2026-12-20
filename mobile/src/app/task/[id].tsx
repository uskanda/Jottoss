import { splitTags, type Task, type TaskChange } from "@jottoss/shared";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { Text, View } from "react-native";
import { useApp } from "@/components/app-provider";
import { DateField } from "@/components/date-field";
import { Screen } from "@/components/screen";
import { Button, Chip, Field, Input, StatusText, styles } from "@/components/ui";
import { UiError } from "@/lib/api";
import { useColors } from "@/lib/theme";

/** タスクを直す画面。どの一覧からも、タイトルを押すと開く。 */
export default function TaskEditorScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { api, showError } = useApp();
  const [task, setTask] = useState<Task | null>(null);

  useEffect(() => {
    api.getTask(id).then(({ task }) => setTask(task), (e) => {
      showError(e);
      router.back();
    });
  }, [api, id, showError]);

  return <Screen>{task ? <EditorForm task={task} /> : <StatusText>読み込み中…</StatusText>}</Screen>;
}

function EditorForm({ task }: { task: Task }) {
  const c = useColors();
  const { api, projects, toast } = useApp();
  const [title, setTitle] = useState(task.title);
  const [memo, setMemo] = useState(task.memo ?? "");
  const [hardDue, setHardDue] = useState(task.hard_due ?? "");
  const [softTarget, setSoftTarget] = useState(task.soft_target ?? "");
  const [projectId, setProjectId] = useState(task.project_id ?? "");
  const [tagsText, setTagsText] = useState(task.tags.join(" "));
  const [knownTags, setKnownTags] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // 使っているタグは後から出す。読めなくても、手で打てば付けられる。
  useEffect(() => {
    api.listTags().then(({ tags }) => setKnownTags(tags.map((t) => t.name)), () => {});
  }, [api]);

  // アーカイブしたプロジェクトは、今そのタスクが入っているときだけ選択肢に残す。
  const options = projects.filter((p) => p.status === "active" || p.id === task.project_id);
  const chosen = new Set(splitTags(tagsText));

  const toggleTag = (name: string) => {
    const now = splitTags(tagsText);
    setTagsText((now.includes(name) ? now.filter((t) => t !== name) : [...now, name]).join(" "));
  };

  const save = async () => {
    const next = {
      title: title.trim(),
      memo: memo.trim() || null,
      hard_due: hardDue || null,
      soft_target: softTarget || null,
      project_id: projectId || null,
    };
    const change: TaskChange = Object.fromEntries(Object.entries(next).filter(([key, value]) => value !== task[key as keyof typeof next]));
    const tags = splitTags(tagsText);
    if (tags.join("\n") !== task.tags.join("\n")) change.tags = tags;
    if (Object.keys(change).length === 0) return router.back();
    setSaving(true);
    try {
      await api.updateTask(task.id, change);
      toast("直しました");
      router.back(); // 一覧は戻ったときに読み直す
    } catch (e) {
      // 入れた内容は残し、この画面の中で理由を伝える。
      setError(e instanceof UiError ? e.message : "保存できませんでした。もう一度試してください。");
      setSaving(false);
    }
  };

  return (
    <View style={{ gap: 16, paddingTop: 12 }}>
      <Field label="タイトル">
        <Input accessibilityLabel="タイトル" value={title} onChangeText={setTitle} maxLength={500} />
      </Field>
      <Field label="メモ">
        <Input accessibilityLabel="メモ" value={memo} onChangeText={setMemo} multiline />
      </Field>
      <Field label="ハード期限" help="ハード期限は本当の締切です。付けたタスクは寝かせに移りません。">
        <DateField label="ハード期限" value={hardDue} onChange={setHardDue} />
      </Field>
      <Field label="目安">
        <DateField label="目安" value={softTarget} onChange={setSoftTarget} />
      </Field>
      <Field label="プロジェクト">
        <View style={styles.wrap}>
          {[{ id: "", name: "未分類", status: "active" as const }, ...options].map((p) => (
            <Chip key={p.id || "none"} pressed={projectId === p.id} onPress={() => setProjectId(p.id)}>
              {p.status === "active" ? p.name : `${p.name}（アーカイブ）`}
            </Chip>
          ))}
        </View>
      </Field>
      <Field label="タグ" help={knownTags.length ? "使っているタグは、押すと付け外しできます。" : undefined}>
        <Input accessibilityLabel="タグ" value={tagsText} onChangeText={setTagsText} placeholder="スペースで区切る" autoCapitalize="none" />
        {knownTags.length > 0 && (
          <View accessibilityLabel="使っているタグ" style={styles.wrap}>
            {knownTags.map((name) => (
              <Chip key={name} pressed={chosen.has(name)} onPress={() => toggleTag(name)}>
                #{name}
              </Chip>
            ))}
          </View>
        )}
      </Field>
      {error && (
        <Text accessibilityRole="alert" style={[styles.small, { color: c.destructive }]}>
          {error}
        </Text>
      )}
      <View style={[styles.row, { gap: 8, justifyContent: "flex-end" }]}>
        <Button variant="outline" onPress={() => router.back()}>
          やめる
        </Button>
        <Button disabled={saving || !title.trim()} onPress={save}>
          保存する
        </Button>
      </View>
    </View>
  );
}
