"use client";

import { Download, StickyNote, Trash2 } from "lucide-react";
import { useEffect, useId, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { api, UiError } from "@/lib/api";
import { MEDIA_KIND_LABEL, mediaFileUrl, mediaName, mediaTileUrl } from "@/lib/library";
import { fileSize, formatWhen } from "@/lib/memos";
import { splitTags } from "@/lib/tags";
import type { Media } from "@/lib/types";
import { useApp } from "./app-provider";
import { AutoTagNote, ConfirmRemoval, DialogError, LoadingBody, OutLink, useAttempt } from "./library-dialog";
import { TagField } from "./tag-field";

export type OpenMedia = { id: string; onChanged: () => void } | null;

/** メディアを大きく見て、直すダイアログ。画面に1つだけ置き、一覧・探す・メモから開く。 */
export function MediaViewer({ open, onClose }: { open: OpenMedia; onClose: () => void }) {
  return (
    <Dialog open={open !== null} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
        {open && <Loader key={open.id} id={open.id} onChanged={open.onChanged} onClose={onClose} />}
      </DialogContent>
    </Dialog>
  );
}

/** 開くたびにサーバーから読み直す。一覧が古くても、直す前の項目は今のものにするため。 */
function Loader({ id, onChanged, onClose }: { id: string; onChanged: () => void; onClose: () => void }) {
  const [media, setMedia] = useState<Media | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.getMedia(id).then(
      (data) => setMedia(data.media),
      (e: unknown) => {
        setError(e instanceof UiError ? e.message : "メディアを読めませんでした。");
        if (!(e instanceof UiError)) console.error(e);
      },
    );
  }, [id]);

  if (!media) return <LoadingBody title="メディア" error={error} />;
  return <MediaForm media={media} onChanged={onChanged} onClose={onClose} />;
}

function MediaForm({ media, onChanged, onClose }: { media: Media; onChanged: () => void; onClose: () => void }) {
  const { openMemo } = useApp();
  const id = useId();
  const [title, setTitle] = useState(media.title);
  const [note, setNote] = useState(media.note);
  const [tagsText, setTagsText] = useState(media.tags.join(" "));
  const [confirming, setConfirming] = useState(false);
  const { busy, error, attempt } = useAttempt();

  const save = (event: FormEvent) => {
    event.preventDefault();
    const change: { title?: string; note?: string; tags?: string[] } = {};
    if (title.trim() !== media.title) change.title = title;
    if (note.trim() !== media.note) change.note = note;
    const tags = splitTags(tagsText);
    if (tags.join("\n") !== media.tags.join("\n")) change.tags = tags;
    if (Object.keys(change).length === 0) return onClose();
    void attempt(async () => {
      await api.editMedia(media.id, change);
      onClose();
      toast("直しました");
      onChanged();
    }, "保存できませんでした。もう一度試してください。");
  };

  const remove = () =>
    attempt(async () => {
      await api.deleteMedia(media.id);
      onClose();
      toast("メディアを消しました");
      onChanged();
    }, "消せませんでした。もう一度試してください。");

  const showMemo = (memoId: string) => {
    onClose();
    openMemo(memoId, onChanged);
  };

  if (confirming) {
    return (
      <ConfirmRemoval
        title="メディアを消しますか"
        description={`「${mediaName(media)}」を消します。画像や動画のファイルも消え、元に戻せません。`}
        confirm="メディアを消す"
        busy={busy}
        error={error}
        onCancel={() => setConfirming(false)}
        onConfirm={remove}
      />
    );
  }

  const meta = [formatWhen(media.createdAt)];
  if (media.file) meta.push(MEDIA_KIND_LABEL[media.file.kind], fileSize(media.file.sizeBytes));

  return (
    <form onSubmit={save} autoComplete="off" className="grid gap-4">
      <DialogHeader>
        <DialogTitle>メディア</DialogTitle>
        <DialogDescription>{meta.join("・")}</DialogDescription>
      </DialogHeader>

      <MediaBody media={media} />

      {(media.file || media.pageUrl || media.sourceUrl) && (
        <div className="grid justify-items-start">
          {media.pageUrl && <OutLink href={media.pageUrl}>載っていたページを開く</OutLink>}
          {media.sourceUrl && <OutLink href={media.sourceUrl}>元のファイルを開く</OutLink>}
          {media.file && (
            <a
              href={mediaFileUrl(media)}
              download={media.file.fileName}
              className="inline-flex min-h-tap max-w-full items-center gap-2 rounded-lg text-primary underline-offset-4 hover:underline"
            >
              <Download aria-hidden className="size-4 shrink-0" />
              <span className="min-w-0 break-words [overflow-wrap:anywhere]">
                保存する<span className="text-muted-foreground">（{media.file.fileName}）</span>
              </span>
            </a>
          )}
        </div>
      )}

      <div className="grid gap-2">
        <Label htmlFor={`${id}-title`}>タイトル</Label>
        <Input id={`${id}-title`} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={300} />
      </div>

      <div className="grid gap-2">
        <Label htmlFor={`${id}-note`}>補足文</Label>
        <Textarea id={`${id}-note`} value={note} onChange={(e) => setNote(e.target.value)} rows={4} maxLength={10000} />
      </div>

      <div className="grid gap-2">
        <TagField id={`${id}-tags`} kind="media" value={tagsText} onChange={setTagsText} />
        <AutoTagNote tags={media.llmTags} />
      </div>

      <DialogError error={error} />

      <DialogFooter className="gap-2">
        <Button type="button" variant="ghost" className="text-muted-foreground sm:mr-auto" disabled={busy} onClick={() => setConfirming(true)}>
          <Trash2 aria-hidden />
          消す
        </Button>
        {media.sourceMemoId && (
          <Button type="button" variant="outline" disabled={busy} onClick={() => showMemo(media.sourceMemoId!)}>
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

/** 画像と動画をその場で見せる。動画は押すまで読み込まず、サムネイルがあれば先に出す。 */
function MediaBody({ media }: { media: Media }) {
  if (!media.file) return <p className="text-sm text-muted-foreground">ファイルはまだ届いていません。</p>;
  const url = mediaFileUrl(media);
  const frame = "mx-auto max-h-[55dvh] w-auto max-w-full rounded-lg border border-border";
  if (media.file.kind === "video") {
    return <video src={url} controls playsInline preload="metadata" poster={media.thumbnail ? (mediaTileUrl(media) ?? undefined) : undefined} className={frame} />;
  }
  // eslint-disable-next-line @next/next/no-img-element -- 静的書き出しでは next/image の最適化を使わない
  return <img src={url} alt={media.title || media.file.fileName} className={frame} />;
}
