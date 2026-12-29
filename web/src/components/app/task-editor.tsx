"use client";

import { CircleSlash, SkipForward, StickyNote } from "lucide-react";
import { useId, useRef, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { api, UiError } from "@/lib/api";
import { scheduleChange, toRepeatForm, waitingUntil } from "@/lib/recurrence";
import { splitTags } from "@/lib/tags";
import type { DateField, Task, TaskChange, TaskStatus } from "@/lib/types";
import { useApp } from "./app-provider";
import { MemoField } from "./memo-field";
import { RepeatField } from "./repeat-field";
import { TagField } from "./tag-field";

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
  const { projects, showError, openMemo } = useApp();
  const id = useId();
  const [title, setTitle] = useState(task.title);
  const [memo, setMemo] = useState(task.memo ?? "");
  // 最後に保存したメモ欄。チェックの付け外しはその場で保存するので、開いたときのタスクとは変わっていく。
  const savedMemo = useRef(task.memo);
  const saveQueue = useRef<Promise<unknown>>(Promise.resolve());
  const [hardDue, setHardDue] = useState(task.hard_due ?? "");
  const [softTarget, setSoftTarget] = useState(task.soft_target ?? "");
  const [repeat, setRepeat] = useState(() => toRepeatForm(task));
  // 繰り返しの出す日は規則（何日前から出すか）が決めるので、欄には繰り返さないときの日付だけを入れる。
  const [showFrom, setShowFrom] = useState(task.recurrence ? "" : (task.show_from ?? ""));
  const [projectId, setProjectId] = useState(task.project_id ?? "");
  const [tagsText, setTagsText] = useState(task.tags.join(" "));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmingMemo, setConfirmingMemo] = useState(false);

  // アーカイブしたプロジェクトは、今そのタスクが入っているときと、選んだ後にアーカイブされたときだけ選択肢に残す。
  const options = projects.filter((p) => p.status === "active" || p.id === task.project_id || p.id === projectId);

  /** 繰り返しを選ぶまでは、今の日付に合わせて繰り返しの欄の初めの値を決め直す。 */
  const changeDates = (hard: string, soft: string) => {
    setHardDue(hard);
    setSoftTarget(soft);
    setRepeat((r) => (r.kind === "none" ? toRepeatForm({ recurrence: null, hard_due: hard || null, soft_target: soft || null }) : r));
  };

  /** 日付の種類を変えたら、入れてある日付もその欄に移す。移す先にもう日付があれば、そのままにする。 */
  const changeField = (field: DateField) => {
    setRepeat((r) => ({ ...r, field }));
    if (field === "hard_due" && !hardDue) {
      setHardDue(softTarget);
      setSoftTarget("");
    }
    if (field === "soft_target" && !softTarget) {
      setSoftTarget(hardDue);
      setHardDue("");
    }
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const schedule = scheduleChange(task, { hard_due: hardDue || null, soft_target: softTarget || null }, repeat);
    if (typeof schedule === "string") return setError(schedule);
    const next = {
      title: title.trim(),
      memo: memo.trim() || null,
      project_id: projectId || null,
    };
    // 送っている途中のチェックがあれば、済むのを待つ。
    await saveQueue.current;
    const before = { ...task, memo: savedMemo.current };
    const change: TaskChange = {
      ...Object.fromEntries(Object.entries(next).filter(([key, value]) => value !== before[key as keyof typeof next])),
      ...schedule,
    };
    if (repeat.kind === "none") {
      if (showFrom && hardDue && showFrom > hardDue) return setError("今やるに出す日は、ハード期限より後にできません。");
      if ((showFrom || null) !== (task.recurrence ? null : task.show_from)) change.show_from = showFrom || null;
    }
    const tags = splitTags(tagsText);
    if (tags.join("\n") !== task.tags.join("\n")) change.tags = tags;
    if (Object.keys(change).length === 0) return onClose();
    setSaving(true);
    try {
      const { task: saved } = await api.updateTask(task.id, change);
      const from = waitingUntil(saved);
      onClose();
      toast(from ? `直しました。${from} から今やるに出ます` : "直しました");
      onSaved();
    } catch (e) {
      // 入れた内容は残し、ダイアログの中で理由を伝える。
      setError(e instanceof UiError ? e.message : "保存できませんでした。もう一度試してください。");
      if (!(e instanceof UiError)) console.error(e);
      setSaving(false);
    }
  };

  // チェックの付け外しは、「保存する」を待たずにその場で保存する。閉じても付けた印が残るようにするためである。
  // 書きかけのメモ欄も一緒に保存する。ほかの欄の書きかけは保存しない。続けて押しても、押した順に送る。
  const toggleCheck = (next: string) => {
    const previous = memo;
    setMemo(next);
    setError(null);
    saveQueue.current = saveQueue.current.then(async () => {
      const text = next.trim() || null;
      try {
        await api.updateTask(task.id, { memo: text });
        savedMemo.current = text;
        onSaved();
      } catch (e) {
        // 付けた印を戻す。その後に書いた文字は消さない。
        setMemo((now) => (now === next ? previous : now));
        setError(e instanceof UiError ? e.message : "チェックを保存できませんでした。もう一度試してください。");
        if (!(e instanceof UiError)) console.error(e);
      }
    });
  };

  // 捨てるのは取り消せる操作なので、確かめずに行い、トーストで元に戻せるようにする。
  // 直しかけの内容は保存しない。捨てるのは、直すのとは別の操作である。
  const drop = async () => {
    setSaving(true);
    try {
      await api.updateTask(task.id, { status: "dropped" });
      onClose();
      toast(task.recurrence ? "捨てました。繰り返しも終わりにしました" : "捨てました。やらないと決められました", {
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

  // 飛ばすのも取り消せる操作なので、確かめずに行い、トーストで元に戻せるようにする。直しかけの内容は保存しない。
  const skip = async () => {
    setSaving(true);
    try {
      const { task: moved } = await api.skipTask(task.id);
      const from = waitingUntil(moved);
      onClose();
      toast(from ? `この回を飛ばしました。次は ${from} から今やるに出ます` : "この回を飛ばしました", {
        action: {
          label: "元に戻す",
          onClick: () => {
            api.skipTask(task.id, true).then(onSaved, showError);
          },
        },
      });
      onSaved();
    } catch (e) {
      setError(e instanceof UiError ? e.message : "飛ばせませんでした。もう一度試してください。");
      if (!(e instanceof UiError)) console.error(e);
      setSaving(false);
    }
  };

  // メモに戻すのは取り消せない（タスクを消す）ので、ダイアログの中で確かめてから行う。
  const toMemo = async () => {
    setSaving(true);
    try {
      const { memo: moved } = await api.taskToMemo(task.id);
      onClose();
      toast("メモに戻しました", { action: { label: "開く", onClick: () => openMemo(moved.id, onSaved) } });
      onSaved();
    } catch (e) {
      setError(e instanceof UiError ? e.message : "メモに戻せませんでした。もう一度試してください。");
      if (!(e instanceof UiError)) console.error(e);
      setSaving(false);
    }
  };

  if (confirmingMemo) {
    return (
      <div className="grid gap-4">
        <DialogHeader>
          <DialogTitle>メモに戻しますか</DialogTitle>
          <DialogDescription>
            {task.source_memo_id
              ? `「${task.title}」を消して、ToDo にする前のメモに戻します。`
              : `「${task.title}」を消して、タイトルだけをメモに残します。`}
            メモ欄・期限・繰り返し・プロジェクト・タグは消え、元に戻せません。直しかけの内容も保存しません。
          </DialogDescription>
        </DialogHeader>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <DialogFooter className="gap-2">
          <Button type="button" variant="outline" disabled={saving} onClick={() => setConfirmingMemo(false)}>
            ToDoのまま残す
          </Button>
          <Button type="button" variant="destructive" disabled={saving} onClick={toMemo}>
            メモに戻す
          </Button>
        </DialogFooter>
      </div>
    );
  }

  return (
    <form onSubmit={submit} autoComplete="off" className="grid gap-4">
      <DialogHeader>
        <DialogTitle>タスクを直す</DialogTitle>
        <DialogDescription className="sr-only">タイトル・メモ・期限・繰り返し・プロジェクト・タグを直す</DialogDescription>
      </DialogHeader>

      <Field label="タイトル" htmlFor={`${id}-title`}>
        <Input id={`${id}-title`} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={500} required />
      </Field>

      <Field label="メモ" htmlFor={`${id}-memo`}>
        <MemoField id={`${id}-memo`} value={memo} onChange={setMemo} onToggle={toggleCheck} />
      </Field>

      <div className="grid grid-cols-2 gap-3">
        <Field label="ハード期限" htmlFor={`${id}-hard`}>
          <Input id={`${id}-hard`} type="date" value={hardDue} onChange={(e) => changeDates(e.target.value, softTarget)} aria-describedby={`${id}-hard-help`} />
        </Field>
        <Field label="目安" htmlFor={`${id}-soft`}>
          <Input id={`${id}-soft`} type="date" value={softTarget} onChange={(e) => changeDates(hardDue, e.target.value)} />
        </Field>
        <p id={`${id}-hard-help`} className="col-span-2 -mt-2 text-sm text-muted-foreground">
          ハード期限は本当の締切です。付けたタスクは寝かせに移りません。
        </p>
      </div>

      <RepeatField value={repeat} onChange={setRepeat} onFieldChange={changeField} />

      {repeat.kind === "none" && (
        <Field label="今やるに出す日" htmlFor={`${id}-show`}>
          <Input
            id={`${id}-show`}
            type="date"
            value={showFrom}
            max={hardDue || undefined}
            onChange={(e) => setShowFrom(e.target.value)}
            aria-describedby={`${id}-show-help`}
          />
          <p id={`${id}-show-help`} className="text-sm text-muted-foreground">
            決めると、その日まで今やるに出ません。空なら、いつも出ます。
          </p>
        </Field>
      )}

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

      <TagField id={`${id}-tags`} value={tagsText} onChange={setTagsText} />

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}

      <DialogFooter className="gap-2">
        <div className="flex flex-wrap gap-2 sm:mr-auto">
          {task.recurrence && DROPPABLE.includes(task.status) && (
            <Button type="button" variant="ghost" className="text-muted-foreground" disabled={saving} onClick={skip}>
              <SkipForward aria-hidden />
              この回を飛ばす
            </Button>
          )}
          {DROPPABLE.includes(task.status) && (
            <Button type="button" variant="ghost" className="text-muted-foreground" disabled={saving} onClick={drop}>
              <CircleSlash aria-hidden />
              捨てる
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            className="text-muted-foreground"
            disabled={saving}
            onClick={() => {
              setError(null);
              setConfirmingMemo(true);
            }}
          >
            <StickyNote aria-hidden />
            メモに戻す
          </Button>
        </div>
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
