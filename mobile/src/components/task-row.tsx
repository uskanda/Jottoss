import { taskMeta, type Task } from "@jottoss/shared";
import { router } from "expo-router";
import { Check, Plus, X } from "lucide-react-native";
import { useState, type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { size, useColors } from "@/lib/theme";
import { useApp } from "./app-provider";
import { styles } from "./ui";

type Props = {
  task: Task;
  /** 提案を処理したときに、一覧を読み直す。 */
  onChanged: () => void;
  leading?: ReactNode;
  trailing?: ReactNode;
  badge?: ReactNode;
  leaving?: boolean;
};

/** タスクの1行。タイトルを押すと直す画面を開く。 */
export function TaskRow({ task, onChanged, leading, trailing, badge, leaving = false }: Props) {
  const c = useColors();
  const { projects } = useApp();
  const meta = taskMeta(task, projects);
  return (
    <View style={{ borderBottomWidth: 1, borderBottomColor: c.border, opacity: leaving ? 0.3 : 1 }}>
      <View style={styles.row}>
        {leading}
        <Pressable
          accessibilityRole="button"
          accessibilityHint="直す画面を開きます"
          onPress={() => router.push({ pathname: "/task/[id]", params: { id: task.id } })}
          style={({ pressed }) => [
            { flex: 1, minHeight: size.tap, paddingHorizontal: 8, paddingVertical: 8, borderRadius: size.radius },
            pressed && { backgroundColor: c.accent },
          ]}
        >
          <Text style={[styles.body, { color: c.foreground, textDecorationLine: leaving ? "line-through" : "none" }]}>
            {badge}
            {task.title}
          </Text>
          {meta ? <Text style={[styles.small, { color: c.mutedForeground }]}>{meta}</Text> : null}
        </Pressable>
        {trailing}
      </View>
      <SuggestionChips task={task} onChanged={onChanged} />
    </View>
  );
}

/** 完了にする丸いボタン。押せる範囲は 44、見た目の丸は 24。 */
export function CheckButton({ title, onPress, disabled }: { title: string; onPress: () => void; disabled?: boolean }) {
  const c = useColors();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`「${title}」を完了にする`}
      disabled={disabled}
      onPress={onPress}
      style={{ width: size.tap, height: size.tap, alignItems: "center", justifyContent: "center" }}
    >
      <View
        style={{
          width: 24,
          height: 24,
          borderRadius: 12,
          borderWidth: 2,
          borderColor: disabled ? c.primary : c.input,
          backgroundColor: disabled ? c.primary : "transparent",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        {disabled && <Check size={16} color={c.primaryForeground} />}
      </View>
    </Pressable>
  );
}

/** 承認待ちのタグの提案。薄いチップで出し、押すと付く。無視しても害はない。 */
function SuggestionChips({ task, onChanged }: { task: Task; onChanged: () => void }) {
  const c = useColors();
  const { api, showError, toast } = useApp();
  const [busy, setBusy] = useState<string | null>(null);
  if (!task.suggested_tags.length) return null;

  const resolve = async (tag: string, action: "accept" | "dismiss") => {
    setBusy(tag);
    try {
      await api.resolveSuggestion(task.id, action, tag);
      toast(action === "accept" ? `#${tag} を付けました` : `#${tag} の提案を消しました`);
      onChanged();
    } catch (e) {
      showError(e);
    } finally {
      setBusy(null);
    }
  };

  return (
    <View accessibilityLabel={`「${task.title}」へのタグの提案`} style={[styles.wrap, { paddingLeft: 48, paddingBottom: 8 }]}>
      {task.suggested_tags.map((tag) => (
        <View key={tag} style={[styles.row, { borderWidth: 1, borderStyle: "dashed", borderColor: c.input, borderRadius: 999 }]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`#${tag} を付ける`}
            disabled={busy === tag}
            onPress={() => resolve(tag, "accept")}
            style={[styles.row, { minHeight: size.tap - 8, paddingLeft: 12, paddingRight: 4, gap: 4 }]}
          >
            <Plus size={16} color={c.mutedForeground} />
            <Text style={[styles.small, { color: c.mutedForeground }]}>#{tag}</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`#${tag} の提案を消す`}
            disabled={busy === tag}
            onPress={() => resolve(tag, "dismiss")}
            style={{ width: size.tap - 8, height: size.tap - 8, alignItems: "center", justifyContent: "center" }}
          >
            <X size={16} color={c.mutedForeground} />
          </Pressable>
        </View>
      ))}
    </View>
  );
}
