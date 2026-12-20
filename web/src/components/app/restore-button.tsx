"use client";

import { Undo2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import type { Task } from "@jottoss/shared";
import { useApp } from "./app-provider";

/** 今やるに戻すボタン。戻せたら onRestored を呼ぶ。一覧はそこで行を消すか読み直す。 */
export function RestoreButton({ task, onStart, onRestored, onFailed }: {
  task: Task;
  onStart?: () => void;
  onRestored: () => void;
  onFailed?: () => void;
}) {
  const { showError } = useApp();
  const [busy, setBusy] = useState(false);
  const restore = async () => {
    setBusy(true);
    onStart?.();
    try {
      await api.updateTask(task.id, { status: "active" });
      toast(`「${task.title}」を今やるに戻しました`);
      onRestored();
    } catch (e) {
      setBusy(false);
      onFailed?.();
      showError(e);
    }
  };
  return (
    <Button variant="outline" className="shrink-0" disabled={busy} onClick={restore}>
      <Undo2 aria-hidden />
      今やるに戻す
    </Button>
  );
}
