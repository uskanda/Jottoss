"use client";

import { CircleSlash } from "lucide-react";
import { useEffect, useId, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { api, UiError } from "@/lib/api";
import { splitTags } from "@/lib/tags";
import type { Task, TaskChange, TaskStatus } from "@/lib/types";
import { useApp } from "./app-provider";
import { ToggleChip } from "./toggle-chip";

type Editing = { task: Task; onSaved: () => void } | null;

/** 本人が捨てられる状態。完了と捨てたものは、先に今やるに戻す。 */
const DROPPABLE: readonly TaskStatus[] = ["active", "dormant", "someday"];

/** タスクを直すダイアログ。画面に1つだけ置き、どの一覧からも開く。 */
export function TaskEditor({ editing, onClose }: { editing: Editing; onClose: () => void }) {
  return (
    <Dialog open={editing !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
        {editing && <EditorForm key={editing.task.id} task={editing.task} onSaved={editing.onSaved} onClose={onClose} />}
      </DialogContent>
    </Dialog>
  );
}

function EditorForm({ task, onSaved, onClose }: { task: Task; onSaved: () => void; onClose: () => void }) {
  const { projects, showError } = useApp();
  const id = useId();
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
    api.listTags().then(
      ({ tags }) => setKnownTags(tags.map((t) => t.name)),
      () => {},
    );
  }, []);

  // アーカイブしたプロジェクトは、今そのタスクが入っているときだけ選択肢に残す。
  const options = projects.filter((p) => p.status === "active" || p.id === task.project_id);
  const chosen = new Set(splitTags(tagsText));

  const toggleTag = (name: string) => {
    const now = splitTags(tagsText);
    setTagsText((now.includes(name) ? now.filter((t) => t !== name) : [...now, name]).join(" "));
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const next = {
      title: title.trim(),
      memo: memo.trim() || null,
      hard_due: hardDue || null,
      soft_target: softTarget || null,
      project_id: projectId || null,
    };
    const change: TaskChange = Object.fromEntries(
      Object.entries(next).filter(([key, value]) => value !== task[key as keyof typeof next]),
    );
    const tags = splitTags(tagsText);
    if (tags.join("\n") !== task.tags.join("\n")) change.tags = tags;
    if (Object.keys(change).length === 0) return onClose();
    setSaving(true);
    try {
      await api.updateTask(task.id, change);
      onClose();
      toast("直しました");
      onSaved();
    } catch (e) {
      // 入れた内容は残し、ダイアログの中で理由を伝える。
      setError(e instanceof UiError ? e.message : "保存できませんでした。もう一度試してください。");
      if (!(e instanceof UiError)) console.error(e);
      setSaving(false);
    }
  };

  // 捨てるのは取り消せる操作なので、確かめずに行い、トーストで元に戻せるようにする。
  // 直しかけの内容は保存しない。捨てるのは、直すのとは別の操作である。
  const drop = async () => {
    setSaving(true);
    try {
      await api.updateTask(task.id, { status: "dropped" });
      onClose();
      toast("捨てました。やらないと決められました", {
        action: {
          label: "元に戻す",
          // 捨てたものから戻せる先は今やるだけである（src/domain/task.ts の遷移表）。
          onClick: () => {
            api.updateTask(task.id, { status: "active" }).then(onSaved, showError);
          },
        },
      });
      onSaved();
    } catch (e) {
      setError(e instanceof UiError ? e.message : "捨てられませんでした。もう一度試してください。");
      if (!(e instanceof UiError)) console.error(e);
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} autoComplete="off" className="grid gap-4">
      <DialogHeader>
        <DialogTitle>タスクを直す</DialogTitle>
        <DialogDescription className="sr-only">タイトル・メモ・期限・プロジェクト・タグを直す</DialogDescription>
      </DialogHeader>

      <Field label="タイトル" htmlFor={`${id}-title`}>
        <Input id={`${id}-title`} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={500} required />
      </Field>

      <Field label="メモ" htmlFor={`${id}-memo`}>
        <Textarea id={`${id}-memo`} value={memo} onChange={(e) => setMemo(e.target.value)} rows={3} />
      </Field>

      <div className="grid grid-cols-2 gap-3">
        <Field label="ハード期限" htmlFor={`${id}-hard`}>
          <Input id={`${id}-hard`} type="date" value={hardDue} onChange={(e) => setHardDue(e.target.value)} aria-describedby={`${id}-hard-help`} />
        </Field>
        <Field label="目安" htmlFor={`${id}-soft`}>
          <Input id={`${id}-soft`} type="date" value={softTarget} onChange={(e) => setSoftTarget(e.target.value)} />
        </Field>
        <p id={`${id}-hard-help`} className="col-span-2 -mt-2 text-sm text-muted-foreground">
          ハード期限は本当の締切です。付けたタスクは寝かせに移りません。
        </p>
      </div>

      <Field label="プロジェクト" htmlFor={`${id}-project`}>
        <NativeSelect id={`${id}-project`} value={projectId} onChange={(e) => setProjectId(e.target.value)}>
          <NativeSelectOption value="">未分類</NativeSelectOption>
          {options.map((p) => (
            <NativeSelectOption key={p.id} value={p.id}>
              {p.status === "active" ? p.name : `${p.name}（アーカイブ）`}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </Field>

      <Field label="タグ" htmlFor={`${id}-tags`}>
        <Input
          id={`${id}-tags`}
          value={tagsText}
          onChange={(e) => setTagsText(e.target.value)}
          placeholder="スペースで区切る"
          aria-describedby={knownTags.length ? `${id}-tags-help` : undefined}
        />
        {knownTags.length > 0 && (
          <>
            <div role="group" aria-label="使っているタグ" className="flex flex-wrap gap-2">
              {knownTags.map((name) => (
                <ToggleChip key={name} pressed={chosen.has(name)} onClick={() => toggleTag(name)}>
                  #{name}
                </ToggleChip>
              ))}
            </div>
            <p id={`${id}-tags-help`} className="text-sm text-muted-foreground">
              使っているタグは、押すと付け外しできます。
            </p>
          </>
        )}
      </Field>

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}

      <DialogFooter className="gap-2">
        {DROPPABLE.includes(task.status) && (
          <Button type="button" variant="ghost" className="text-muted-foreground sm:mr-auto" disabled={saving} onClick={drop}>
            <CircleSlash aria-hidden />
            捨てる
          </Button>
        )}
        <Button type="button" variant="outline" onClick={onClose}>
          やめる
        </Button>
        <Button type="submit" disabled={saving}>
          保存する
        </Button>
      </DialogFooter>
    </form>
  );
}

function Field({ label, htmlFor, children }: { label: string; htmlFor: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-2">
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
    </div>
  );
}
