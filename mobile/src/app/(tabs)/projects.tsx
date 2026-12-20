import { tagText, type Project } from "@jottoss/shared";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { Pressable, Switch, Text, View } from "react-native";
import { useApp } from "@/components/app-provider";
import { Screen } from "@/components/screen";
import { Badge, Button, Input, PageTitle, StatusText, styles } from "@/components/ui";
import { size, useColors } from "@/lib/theme";

export default function ProjectsScreen() {
  const c = useColors();
  const { api, projects, loadProjects, showError, toast } = useApp();
  const [loaded, setLoaded] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [name, setName] = useState("");

  const load = useCallback(() => loadProjects().then(() => setLoaded(true)), [loadProjects]);
  useFocusEffect(useCallback(() => void load().catch(showError), [load, showError]));

  const create = async () => {
    const text = name.trim();
    if (!text) return;
    setName("");
    try {
      await api.createProject(text);
      await load();
    } catch (e) {
      setName((now) => now || text); // 入れた文字を失わない
      showError(e);
    }
  };

  const setStatus = async (project: Project, status: Project["status"]) => {
    await api.setProjectStatus(project.id, status);
    if (status === "archived") {
      toast(`「${project.name}」をアーカイブしました。タスクは残ります`, {
        label: "元に戻す",
        onPress: () => void setStatus(project, "active").catch(showError),
      });
    }
    await load();
  };

  const shown = showArchived ? projects : projects.filter((p) => p.status === "active");

  return (
    <Screen>
      <PageTitle>プロジェクト</PageTitle>
      <View style={[styles.row, { gap: 8, marginVertical: 12 }]}>
        <Input
          accessibilityLabel="新しいプロジェクトの名前"
          value={name}
          onChangeText={setName}
          onSubmitEditing={create}
          returnKeyType="done"
          placeholder="新しいプロジェクトの名前"
          maxLength={100}
          style={{ flex: 1 }}
        />
        <Button onPress={create}>作る</Button>
      </View>
      <StatusText>
        {!loaded
          ? "読み込み中…"
          : shown.length
            ? "名前を押すと、そのプロジェクトの今やるものを見られます。"
            : "プロジェクトはまだありません。まとまりのある用事ができたら作ってください。"}
      </StatusText>
      {shown.map((project) => (
        <ProjectRow key={project.id} project={project} onToggle={(status) => setStatus(project, status)} />
      ))}
      <View style={[styles.row, { minHeight: size.tap, gap: 12, marginTop: 8 }]}>
        <Switch
          accessibilityLabel="アーカイブしたものも見る"
          value={showArchived}
          onValueChange={setShowArchived}
          trackColor={{ true: c.primary, false: c.border }}
        />
        <Text style={[styles.body, { color: c.foreground }]}>アーカイブしたものも見る</Text>
      </View>
    </Screen>
  );
}

function ProjectRow({ project, onToggle }: { project: Project; onToggle: (status: Project["status"]) => Promise<void> }) {
  const c = useColors();
  const { showError } = useApp();
  const [busy, setBusy] = useState(false);
  const archived = project.status === "archived";
  const details = [`今やる ${project.active_count}件`];
  if (project.tags.length) details.push(tagText(project.tags));
  const toggle = async () => {
    setBusy(true);
    try {
      await onToggle(archived ? "active" : "archived");
    } catch (e) {
      showError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <View style={[styles.row, { gap: 4, borderBottomWidth: 1, borderBottomColor: c.border }]}>
      {/* 名前を押すと、今やるの画面をそのプロジェクトで絞り込む。 */}
      <Pressable
        accessibilityRole="link"
        accessibilityHint="このプロジェクトの今やるものを開きます"
        onPress={() => router.navigate({ pathname: "/", params: { project: project.id } })}
        style={({ pressed }) => [{ flex: 1, minHeight: size.tap, paddingHorizontal: 8, paddingVertical: 8, borderRadius: size.radius }, pressed && { backgroundColor: c.accent }]}
      >
        <Text style={[styles.body, { color: c.foreground }]}>
          {archived && <Badge>アーカイブ</Badge>}
          {project.name}
        </Text>
        <Text style={[styles.small, { color: c.mutedForeground }]}>{details.join("・")}</Text>
      </Pressable>
      <Button variant="outline" disabled={busy} onPress={toggle}>
        {archived ? "戻す" : "アーカイブ"}
      </Button>
    </View>
  );
}
