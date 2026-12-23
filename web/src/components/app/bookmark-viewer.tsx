"use client";

import { Bookmark as BookmarkIcon, StickyNote, Trash2 } from "lucide-react";
import { useEffect, useId, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { api, UiError } from "@/lib/api";
import { bookmarkName, bookmarkThumbnailUrl, hostOf } from "@/lib/library";
import { formatWhen } from "@/lib/memos";
import { splitTags } from "@/lib/tags";
import type { Bookmark } from "@/lib/types";
import { useApp } from "./app-provider";
import { AutoTagNote, ConfirmRemoval, DialogError, LoadingBody, OutLink, useAttempt } from "./library-dialog";
import { TagField } from "./tag-field";
import { Thumb } from "./thumb";

export type OpenBookmark = { id: string; onChanged: () => void } | null;

/** ブックマークを見て、直すダイアログ。画面に1つだけ置き、一覧・探す・メモから開く。 */
export function BookmarkViewer({ open, onClose }: { open: OpenBookmark; onClose: () => void }) {
  return (
    <Dialog open={open !== null} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
        {open && <Loader key={open.id} id={open.id} onChanged={open.onChanged} onClose={onClose} />}
      </DialogContent>
    </Dialog>
  );
}

function Loader({ id, onChanged, onClose }: { id: string; onChanged: () => void; onClose: () => void }) {
  const [bookmark, setBookmark] = useState<Bookmark | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.getBookmark(id).then(
      (data) => setBookmark(data.bookmark),
      (e: unknown) => {
        setError(e instanceof UiError ? e.message : "ブックマークを読めませんでした。");
        if (!(e instanceof UiError)) console.error(e);
      },
    );
  }, [id]);

  if (!bookmark) return <LoadingBody title="ブックマーク" error={error} />;
  return <BookmarkForm bookmark={bookmark} onChanged={onChanged} onClose={onClose} />;
}

function BookmarkForm({ bookmark, onChanged, onClose }: { bookmark: Bookmark; onChanged: () => void; onClose: () => void }) {
  const { openMemo } = useApp();
  const id = useId();
  const [title, setTitle] = useState(bookmark.title);
  const [summary, setSummary] = useState(bookmark.summary);
  const [note, setNote] = useState(bookmark.note);
  const [tagsText, setTagsText] = useState(bookmark.tags.join(" "));
  const [confirming, setConfirming] = useState(false);
  const { busy, error, attempt } = useAttempt();
  const image = bookmarkThumbnailUrl(bookmark);

  const save = (event: FormEvent) => {
    event.preventDefault();
    const change: { title?: string; summary?: string; note?: string; tags?: string[] } = {};
    if (title.trim() !== bookmark.title) change.title = title;
    if (summary.trim() !== bookmark.summary) change.summary = summary;
    if (note.trim() !== bookmark.note) change.note = note;
    const tags = splitTags(tagsText);
    if (tags.join("\n") !== bookmark.tags.join("\n")) change.tags = tags;
    if (Object.keys(change).length === 0) return onClose();
    void attempt(async () => {
      await api.editBookmark(bookmark.id, change);
      onClose();
      toast("直しました");
      onChanged();
    }, "保存できませんでした。もう一度試してください。");
  };

  const remove = () =>
    attempt(async () => {
      await api.deleteBookmark(bookmark.id);
      onClose();
      toast("ブックマークを消しました");
      onChanged();
    }, "消せませんでした。もう一度試してください。");

  const showMemo = (memoId: string) => {
    onClose();
    openMemo(memoId, onChanged);
  };

  if (confirming) {
    return (
      <ConfirmRemoval
        title="ブックマークを消しますか"
        description={`「${bookmarkName(bookmark)}」を消します。元に戻せません。ページそのものは消えません。`}
        confirm="ブックマークを消す"
        busy={busy}
        error={error}
        onCancel={() => setConfirming(false)}
        onConfirm={remove}
      />
    );
  }

  return (
    <form onSubmit={save} autoComplete="off" className="grid gap-4">
      <DialogHeader>
        <DialogTitle>ブックマーク</DialogTitle>
        <DialogDescription>
          {hostOf(bookmark.url)}・{formatWhen(bookmark.createdAt)}
        </DialogDescription>
      </DialogHeader>

      {image && <Thumb src={image} icon={BookmarkIcon} className="aspect-video w-full rounded-lg border border-border" />}

      <OutLink href={bookmark.url}>ページを開く</OutLink>

      <div className="grid gap-2">
        <Label htmlFor={`${id}-title`}>タイトル</Label>
        <Input id={`${id}-title`} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={300} />
      </div>

      <div className="grid gap-2">
        <Label htmlFor={`${id}-summary`}>要約文</Label>
        <Textarea id={`${id}-summary`} value={summary} onChange={(e) => setSummary(e.target.value)} rows={5} maxLength={2000} />
      </div>

      <div className="grid gap-2">
        <Label htmlFor={`${id}-note`}>補足文</Label>
        <Textarea id={`${id}-note`} value={note} onChange={(e) => setNote(e.target.value)} rows={3} maxLength={10000} />
      </div>

      <div className="grid gap-2">
        <TagField id={`${id}-tags`} kind="bookmark" value={tagsText} onChange={setTagsText} />
        <AutoTagNote tags={bookmark.llmTags} />
      </div>

      <DialogError error={error} />

      <DialogFooter className="gap-2">
        <Button type="button" variant="ghost" className="text-muted-foreground sm:mr-auto" disabled={busy} onClick={() => setConfirming(true)}>
          <Trash2 aria-hidden />
          消す
        </Button>
        {bookmark.sourceMemoId && (
          <Button type="button" variant="outline" disabled={busy} onClick={() => showMemo(bookmark.sourceMemoId!)}>
            <StickyNote aria-hidden />
            元のメモを開く
          </Button>
        )}
        <Button type="submit" disabled={busy}>
          保存する
        </Button>
      </DialogFooter>
    </form>
  );
}
