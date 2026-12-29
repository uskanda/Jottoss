"use client";

import { Check, Plus, X } from "lucide-react";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { api } from "@/lib/api";
import { waitingUntil } from "@/lib/recurrence";
import { tagText } from "@/lib/tags";
import type { Project, Task } from "@/lib/types";
import { cn } from "@/lib/utils";
import { useApp } from "./app-provider";

/** 行が消えるまでの時間。globals の動きの長さと合わせる。 */
export const LEAVE_MS = 300;

export function taskMeta(task: Task, projects: Project[]): string {
  const parts: string[] = [];
  const project = projects.find((p) => p.id === task.project_id);
  if (project) parts.push(project.name);
  if (task.tags.length) parts.push(tagText(task.tags));
  if (task.hard_due) parts.push(`期限 ${task.hard_due}`);
  if (task.soft_target) parts.push(`目安 ${task.soft_target}`);
  if (task.recurrence_label) parts.push(`繰り返し ${task.recurrence_label}`);
  const from = waitingUntil(task);
  if (from) parts.push(`${from} から今やるに出ます`);
  return parts.join("・");
}

type Props = {
  task: Task;
  /** 直したときや提案を処理したときに、一覧を読み直す。 */
  onChanged: () => void;
  leading?: ReactNode;
  trailing?: ReactNode;
  badge?: ReactNode;
  leaving?: boolean;
};

/** タスクの1行。タイトルを押すと直すダイアログを開く。 */
export function TaskRow({ task, onChanged, leading, trailing, badge, leaving = false }: Props) {
  const { projects, openEditor } = useApp();
  const meta = taskMeta(task, projects);
  return (
    <li
      className={cn(
        "border-b border-border transition-opacity duration-300 last:border-b-0",
        leaving && "pointer-events-none opacity-0",
      )}
    >
      <div className="flex items-center gap-1">
        {leading}
        <button
          type="button"
          onClick={() => openEditor(task, onChanged)}
          className="flex min-h-tap min-w-0 flex-1 flex-col items-start rounded-lg px-2 py-2 text-left hover:bg-accent/50"
        >
          <span className={cn("break-words [overflow-wrap:anywhere]", leaving && "line-through")}>
            {badge}
            {task.title}
            <span className="sr-only"> を直す</span>
          </span>
          {meta && <span className="text-sm text-muted-foreground">{meta}</span>}
        </button>
        {trailing}
      </div>
      <SuggestionChips task={task} onChanged={onChanged} />
    </li>
  );
}

/** 完了にする丸いボタン。押せる範囲は 44px、見た目の丸は 24px。 */
export function CheckButton({ title, onClick, disabled }: { title: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={`「${title}」を完了にする`}
      className="group grid size-tap shrink-0 place-items-center rounded-full"
    >
      <span className="grid size-6 place-items-center rounded-full border-2 border-input transition-colors duration-150 group-hover:border-primary group-disabled:border-primary group-disabled:bg-primary">
        <Check aria-hidden className="size-4 text-primary-foreground opacity-0 group-disabled:opacity-100" />
      </span>
    </button>
  );
}

export function StatusBadge({ children }: { children: ReactNode }) {
  return (
    <Badge variant="secondary" className="mr-2 align-middle font-normal">
      {children}
    </Badge>
  );
}

/** 承認待ちのタグの提案。薄いチップで出し、押すと付く。無視しても害はない。 */
function SuggestionChips({ task, onChanged }: { task: Task; onChanged: () => void }) {
  const { showError } = useApp();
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
    <div role="group" aria-label={`「${task.title}」へのタグの提案`} className="flex flex-wrap gap-2 pb-2 pl-12">
      {task.suggested_tags.map((tag) => (
        <span key={tag} className="inline-flex items-center rounded-full border border-dashed border-input text-sm text-muted-foreground">
          <button
            type="button"
            disabled={busy === tag}
            onClick={() => resolve(tag, "accept")}
            aria-label={`#${tag} を付ける`}
            className="inline-flex h-tap items-center gap-1 rounded-l-full pr-1 pl-3 hover:text-foreground"
          >
            <Plus aria-hidden className="size-4" />#{tag}
          </button>
          <button
            type="button"
            disabled={busy === tag}
            onClick={() => resolve(tag, "dismiss")}
            aria-label={`#${tag} の提案を消す`}
            className="grid size-tap place-items-center rounded-r-full hover:text-foreground"
          >
            <X aria-hidden className="size-4" />
          </button>
        </span>
      ))}
    </div>
  );
}
