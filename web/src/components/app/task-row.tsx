"use client";

import { CalendarPlus, Check, Plus, X } from "lucide-react";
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

/** 承認待ちの提案。タグと、タイトルの日付の語から読んだ日付。薄いチップで出し、押すと付く。無視しても害はない。 */
function SuggestionChips({ task, onChanged }: { task: Task; onChanged: () => void }) {
  const { showError } = useApp();
  const [busy, setBusy] = useState<string | null>(null);
  const date = task.date_suggestion;
  if (!task.suggested_tags.length && !date) return null;

  const run = async (key: string, send: () => Promise<unknown>, done: string) => {
    setBusy(key);
    try {
      await send();
      toast(done);
      onChanged();
    } catch (e) {
      showError(e);
    } finally {
      setBusy(null);
    }
  };
  const resolveTag = (tag: string, action: "accept" | "dismiss") =>
    run(tag, () => api.resolveSuggestion(task.id, action, tag), action === "accept" ? `#${tag} を付けました` : `#${tag} の提案を消しました`);
  // タグの名前とぶつからないよう、日付のチップの印は空の文字列にする。
  const dateLabel = date && `${date.field === "hard_due" ? "期限" : "目安"} ${date.date}`;
  const resolveDate = (action: "accept" | "dismiss") =>
    run("", () => api.resolveDateSuggestion(task.id, action), action === "accept" ? `${dateLabel} を付けました` : "日付の候補を消しました");

  return (
    <div role="group" aria-label={`「${task.title}」への提案`} className="flex flex-wrap gap-2 pb-2 pl-12">
      {date && (
        <Chip
          label={dateLabel!}
          icon={<CalendarPlus aria-hidden className="size-4" />}
          acceptLabel={`${dateLabel} を付ける（「${date.phrase}」から）`}
          dismissLabel="日付の候補を消す"
          disabled={busy === ""}
          onAccept={() => resolveDate("accept")}
          onDismiss={() => resolveDate("dismiss")}
        />
      )}
      {task.suggested_tags.map((tag) => (
        <Chip
          key={tag}
          label={`#${tag}`}
          icon={<Plus aria-hidden className="size-4" />}
          acceptLabel={`#${tag} を付ける`}
          dismissLabel={`#${tag} の提案を消す`}
          disabled={busy === tag}
          onAccept={() => resolveTag(tag, "accept")}
          onDismiss={() => resolveTag(tag, "dismiss")}
        />
      ))}
    </div>
  );
}

/** 提案の1つ。左を押すと付き、右の × で消す。 */
function Chip(props: {
  label: string;
  icon: ReactNode;
  acceptLabel: string;
  dismissLabel: string;
  disabled: boolean;
  onAccept: () => void;
  onDismiss: () => void;
}) {
  return (
    <span className="inline-flex items-center rounded-full border border-dashed border-input text-sm text-muted-foreground">
      <button
        type="button"
        disabled={props.disabled}
        onClick={props.onAccept}
        aria-label={props.acceptLabel}
        className="inline-flex h-tap items-center gap-1 rounded-l-full pr-1 pl-3 hover:text-foreground"
      >
        {props.icon}
        {props.label}
      </button>
      <button
        type="button"
        disabled={props.disabled}
        onClick={props.onDismiss}
        aria-label={props.dismissLabel}
        className="grid size-tap place-items-center rounded-r-full hover:text-foreground"
      >
        <X aria-hidden className="size-4" />
      </button>
    </span>
  );
}
