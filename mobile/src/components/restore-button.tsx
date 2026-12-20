import type { Task } from "@jottoss/shared";
import { Undo2 } from "lucide-react-native";
import { useState } from "react";
import { useColors } from "@/lib/theme";
import { useApp } from "./app-provider";
import { Button } from "./ui";

/** 今やるに戻すボタン。戻せたら onRestored を呼ぶ。 */
export function RestoreButton({ task, onRestored }: { task: Task; onRestored: () => void }) {
  const c = useColors();
  const { api, showError, toast } = useApp();
  const [busy, setBusy] = useState(false);
  const restore = async () => {
    setBusy(true);
    try {
      await api.updateTask(task.id, { status: "active" });
      toast(`「${task.title}」を今やるに戻しました`);
      onRestored();
    } catch (e) {
      setBusy(false);
      showError(e);
    }
  };
  return (
    <Button variant="outline" disabled={busy} onPress={restore} icon={<Undo2 size={16} color={c.foreground} />} accessibilityLabel={`「${task.title}」を今やるに戻す`}>
      戻す
    </Button>
  );
}
