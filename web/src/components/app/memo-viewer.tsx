"use client";

import { FileText, ListTodo, Trash2, X } from "lucide-react";
import { useEffect, useId, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { api, UiError } from "@/lib/api";
import {
  attachmentUrl,
  fileSize,
  formatWhen,
  isLocked,
  MEMO_STATE_LABEL,
  memoPreview,
  memoSource,
  memoState,
} from "@/lib/memos";
import { splitTags } from "@/lib/tags";
import type { Bookmark, Media, Memo, MemoAttachment, Task } from "@/lib/types";
import { useApp } from "./app-provider";
import { BookmarkRow, MediaRow } from "./library-row";
import { TagField } from "./tag-field";
import { StatusBadge } from "./task-row";

export type OpenMemo = { id: string; onChanged: () => void } | null;

/** メモを見て直すダイアログ。画面に1つだけ置き、どの一覧からも開く。 */
export function MemoViewer({ open, onClose }: { open: OpenMemo; onClose: () => void }) {
  return (
    <Dialog open={open !== null} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
        {open && <Loader key={open.id} id={open.id} onChanged={open.onChanged} onClose={onClose} />}
      </DialogContent>
    </Dialog>
  );
}

/** 開くたびにサーバーから読み直す。一覧が古くても、直す前の本文は今のものにするため。 */
function Loader({ id, onChanged, onClose }: { id: string; onChanged: () => void; onClose: () => void }) {
  const [loaded, setLoaded] = useState<{ memo: Memo; taskId: string | null } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.getMemo(id).then(setLoaded, (e: unknown) => {
      setError(e instanceof UiError ? e.message : "メモを読めませんでした。");
      if (!(e instanceof UiError)) console.error(e);
    });
  }, [id]);

  if (!loaded) {
    return (
      <DialogHeader>
        <DialogTitle>メモ</DialogTitle>
        <DialogDescription role={error ? "alert" : "status"} className={error ? "text-destructive" : undefined}>
          {error ?? "読み込み中…"}
        </DialogDescription>
      </DialogHeader>
    );
  }
  return <MemoForm initial={loaded.memo} initialTaskId={loaded.taskId} onChanged={onChanged} onClose={onClose} />;
}

type Confirming = { kind: "memo" } | { kind: "attachment"; attachment: MemoAttachment } | null;

function MemoForm({
  initial,
  initialTaskId,
  onChanged,
  onClose,
}: {
  initial: Memo;
  initialTaskId: string | null;
  onChanged: () => void;
  onClose: () => void;
}) {
  const { openEditor } = useApp();
  const id = useId();
  const [memo, setMemo] = useState(initial);
  const [taskId, setTaskId] = useState(initialTaskId);
  const [body, setBody] = useState(initial.body);
  const [tagsText, setTagsText] = useState(initial.tags.join(" "));
  const [confirming, setConfirming] = useState<Confirming>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const locked = isLocked(memo);
  const state = memoState(memo);

  /** 失敗はダイアログの中で伝え、入れた本文は残す。 */
  const attempt = async (work: () => Promise<void>, fallback: string) => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (e) {
      setError(e instanceof UiError ? e.message : fallback);
      if (!(e instanceof UiError)) console.error(e);
    } finally {
      setBusy(false);
    }
  };

  const save = (event: FormEvent) => {
    event.preventDefault();
    const change: { body?: string; tags?: string[] } = {};
    if (!locked && body !== memo.body) change.body = body;
    const tags = splitTags(tagsText);
    if (tags.join("\n") !== memo.tags.join("\n")) change.tags = tags;
    if (Object.keys(change).length === 0) return onClose();
    void attempt(async () => {
      await api.editMemo(memo.id, change);
      onClose();
      toast("直しました");
      onChanged();
    }, "保存できませんでした。もう一度試してください。");
  };

  const openTask = (task: Task) => {
    onClose();
    openEditor(task, onChanged);
  };

  const toTask = () =>
    attempt(async () => {
      const { task, created } = await api.memoToTask(memo.id);
      setTaskId(task.id);
      onChanged();
      toast(created ? "ToDoにしました。メモは残ります" : "このメモからは、もう ToDo を作ってあります", {
        action: { label: "開く", onClick: () => openTask(task) },
      });
    }, "ToDoにできませんでした。もう一度試してください。");

  const showTask = () =>
    attempt(async () => {
      if (taskId) openTask((await api.getTask(taskId)).task);
    }, "ToDoを開けませんでした。");

  const remove = () =>
    attempt(async () => {
      await api.deleteMemo(memo.id);
      onClose();
      toast("メモを消しました");
      onChanged();
    }, "消せませんでした。もう一度試してください。");

  const removeAttachment = (attachment: MemoAttachment) =>
    attempt(async () => {
      const next = await api.removeAttachment(memo.id, attachment.id);
      setMemo(next.memo);
      setConfirming(null);
      toast(`「${attachment.fileName}」を外しました`);
      onChanged();
    }, "添付を外せませんでした。もう一度試してください。");

  // 取り消せない操作だけ、ダイアログの中で確かめる。
  if (confirming) {
    const target = confirming.kind === "memo" ? `「${memoPreview(memo)}」` : `「${confirming.attachment.fileName}」`;
    return (
      <div className="grid gap-4">
        <DialogHeader>
          <DialogTitle>{confirming.kind === "memo" ? "メモを消しますか" : "添付を外しますか"}</DialogTitle>
          <DialogDescription>
            {target}
            {confirming.kind === "memo"
              ? "を消します。スマホからも消え、元に戻せません。"
              : "をメモから外します。スマホからも消え、元に戻せません。"}
          </DialogDescription>
        </DialogHeader>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <DialogFooter className="gap-2">
          <Button type="button" variant="outline" disabled={busy} onClick={() => setConfirming(null)}>
            残す
          </Button>
          <Button
            type="button"
            variant="destructive"
            disabled={busy}
            onClick={() => (confirming.kind === "memo" ? remove() : removeAttachment(confirming.attachment))}
          >
            {confirming.kind === "memo" ? "メモを消す" : "添付を外す"}
          </Button>
        </DialogFooter>
      </div>
    );
  }

  const meta = [formatWhen(memo.createdAt), memoSource(memo)];
  if (state !== "UNPROCESSED") meta.push(MEMO_STATE_LABEL[state]);
  if (memo.archivedAt != null) meta.push("アーカイブ");

  return (
    <form onSubmit={save} autoComplete="off" className="grid gap-4">
      <DialogHeader>
        <DialogTitle>メモ</DialogTitle>
        <DialogDescription>{meta.join("・")}</DialogDescription>
      </DialogHeader>

      <div className="grid gap-2">
        <Label htmlFor={`${id}-body`}>本文</Label>
        <Textarea
          id={`${id}-body`}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          rows={6}
          disabled={locked}
          aria-describedby={locked ? `${id}-locked` : undefined}
        />
        {locked && (
          <p id={`${id}-locked`} className="text-sm text-muted-foreground">
            送信を始めたメモなので、本文は直せず、消すこともできません。タグは付け外しできます。
          </p>
        )}
      </div>

      <TagField id={`${id}-tags`} value={tagsText} onChange={setTagsText} />

      {memo.attachments.length > 0 && (
        <section aria-labelledby={`${id}-files`} className="grid gap-2">
          <h2 id={`${id}-files`} className="text-sm font-medium">
            添付
          </h2>
          <ul className="grid gap-3">
            {memo.attachments.map((a) => (
              <li key={a.id} className="grid gap-1">
                <AttachmentView attachment={a} />
                <div className="flex items-center gap-2 text-sm text-muted-foreground">
                  <span className="min-w-0 flex-1 break-words [overflow-wrap:anywhere]">
                    {a.fileName}（{fileSize(a.sizeBytes)}）
                  </span>
                  {!locked && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="size-tap shrink-0"
                      disabled={busy}
                      aria-label={`「${a.fileName}」を外す`}
                      onClick={() => setConfirming({ kind: "attachment", attachment: a })}
                    >
                      <X aria-hidden />
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      <Derived memoId={memo.id} headingId={`${id}-derived`} onChanged={onChanged} onClose={onClose} />

      {memo.deliveries.length > 0 && (
        <section aria-labelledby={`${id}-deliveries`} className="grid gap-1">
          <h2 id={`${id}-deliveries`} className="text-sm font-medium">
            転送
          </h2>
          <ul className="grid gap-1 text-sm">
            {memo.deliveries.map((d) => (
              <li key={d.id}>
                {d.destinationName}：{MEMO_STATE_LABEL[d.status]}
                {d.lastError && <span className="block text-muted-foreground">{d.lastError}</span>}
              </li>
            ))}
          </ul>
          <p className="text-sm text-muted-foreground">転送はサーバーが規則に従って行います。</p>
        </section>
      )}

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}

      <DialogFooter className="gap-2">
        {!locked && (
          <Button
            type="button"
            variant="ghost"
            className="text-muted-foreground sm:mr-auto"
            disabled={busy}
            onClick={() => setConfirming({ kind: "memo" })}
          >
            <Trash2 aria-hidden />
            消す
          </Button>
        )}
        {taskId ? (
          <Button type="button" variant="outline" disabled={busy} onClick={showTask}>
            <ListTodo aria-hidden />
            ToDoを開く
          </Button>
        ) : (
          <Button type="button" variant="outline" disabled={busy} onClick={toTask}>
            <ListTodo aria-hidden />
            ToDoにする
          </Button>
        )}
        <Button type="submit" disabled={busy}>
          保存する
        </Button>
      </DialogFooter>
    </form>
  );
}

type DerivedProps = { memoId: string; headingId: string; onChanged: () => void; onClose: () => void };

/**
 * このメモから取り込みが作ったメディアとブックマーク。1件も無ければ何も出さない。
 * 押すとメモのダイアログを閉じて、そのメディアやブックマークを開く。
 */
function Derived({ memoId, headingId, onChanged, onClose }: DerivedProps) {
  const [derived, setDerived] = useState<{ media: Media[]; bookmarks: Bookmark[] } | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    Promise.all([api.listMedia({ memoId }), api.listBookmarks({ memoId })]).then(
      ([m, b]) => setDerived({ media: m.media, bookmarks: b.bookmarks }),
      (e: unknown) => {
        // メモそのものは読めているので、ここだけ読めなかったことを伝える。
        setFailed(true);
        if (!(e instanceof UiError)) console.error(e);
      },
    );
  }, [memoId]);

  if (failed) {
    return (
      <p role="status" className="text-sm text-muted-foreground">
        このメモから作ったメディアとブックマークを読み込めませんでした。メモを開き直すと、もう一度読み込みます。
      </p>
    );
  }
  if (!derived || derived.media.length + derived.bookmarks.length === 0) return null;
  return (
    <section aria-labelledby={headingId} className="grid gap-1">
      <h2 id={headingId} className="text-sm font-medium">
        このメモから作ったもの
      </h2>
      <ul>
        {derived.media.map((media) => (
          <MediaRow key={media.id} media={media} onChanged={onChanged} beforeOpen={onClose} badge={<StatusBadge>メディア</StatusBadge>} />
        ))}
        {derived.bookmarks.map((bookmark) => (
          <BookmarkRow
            key={bookmark.id}
            bookmark={bookmark}
            onChanged={onChanged}
            beforeOpen={onClose}
            badge={<StatusBadge>ブックマーク</StatusBadge>}
          />
        ))}
      </ul>
    </section>
  );
}

/** 画像と動画はその場で見せる。PDF などは保存のリンクにする（添付の応答は sandbox なので、開くより確実）。 */
function AttachmentView({ attachment: a }: { attachment: MemoAttachment }) {
  if (!a.stored) {
    return <p className="text-sm text-muted-foreground">この添付はスマホにだけあります。</p>;
  }
  const url = attachmentUrl(a.id);
  if (a.mimeType.startsWith("image/")) {
    // eslint-disable-next-line @next/next/no-img-element -- 静的書き出しでは next/image の最適化を使わない
    return <img src={url} alt={a.fileName} loading="lazy" className="max-h-72 w-auto max-w-full rounded-lg border border-border" />;
  }
  if (a.mimeType.startsWith("video/")) {
    return <video src={url} controls preload="metadata" className="max-h-72 max-w-full rounded-lg border border-border" />;
  }
  return (
    <a href={url} download={a.fileName} className="inline-flex h-tap items-center gap-2 text-primary">
      <FileText aria-hidden className="size-5" />
      保存する
    </a>
  );
}
