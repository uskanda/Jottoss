"use client";

import { ExternalLink } from "lucide-react";
import { useCallback, useState } from "react";
import { Button } from "@/components/ui/button";
import { DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { UiError } from "@/lib/api";
import { hostOf } from "@/lib/library";
import { tagText } from "@/lib/tags";

// メディアとブックマークのダイアログで同じに使う部品。

/** 失敗をダイアログの中で伝える。入れた文字は残す。 */
export function useAttempt() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const attempt = useCallback(async (work: () => Promise<void>, fallback: string) => {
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
  }, []);
  return { busy, error, attempt };
}

export function DialogError({ error }: { error: string | null }) {
  if (!error) return null;
  return (
    <p role="alert" className="text-sm text-destructive">
      {error}
    </p>
  );
}

/** 読み込み中と、読めなかったときの中身。 */
export function LoadingBody({ title, error }: { title: string; error: string | null }) {
  return (
    <DialogHeader>
      <DialogTitle>{title}</DialogTitle>
      <DialogDescription role={error ? "alert" : "status"} className={error ? "text-destructive" : undefined}>
        {error ?? "読み込み中…"}
      </DialogDescription>
    </DialogHeader>
  );
}

type ConfirmProps = {
  title: string;
  description: string;
  /** 消すボタンの文。結果で書く（「メディアを消す」）。 */
  confirm: string;
  busy: boolean;
  error: string | null;
  onCancel: () => void;
  onConfirm: () => void;
};

/** 取り消せない操作を、ダイアログの中で確かめる。 */
export function ConfirmRemoval({ title, description, confirm, busy, error, onCancel, onConfirm }: ConfirmProps) {
  return (
    <div className="grid gap-4">
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>{description}</DialogDescription>
      </DialogHeader>
      <DialogError error={error} />
      <DialogFooter className="gap-2">
        <Button type="button" variant="outline" disabled={busy} onClick={onCancel}>
          残す
        </Button>
        <Button type="button" variant="destructive" disabled={busy} onClick={onConfirm}>
          {confirm}
        </Button>
      </DialogFooter>
    </div>
  );
}

/** 外のページを新しいタブで開くリンク。行き先のサイトの名前を添える。 */
export function OutLink({ href, children }: { href: string; children: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex min-h-tap max-w-full items-center gap-2 rounded-lg text-primary underline-offset-4 hover:underline"
    >
      <ExternalLink aria-hidden className="size-4 shrink-0" />
      <span className="min-w-0 break-words [overflow-wrap:anywhere]">
        {children}
        <span className="text-muted-foreground">（{hostOf(href)}）</span>
        <span className="sr-only">。新しいタブで開きます</span>
      </span>
    </a>
  );
}

/** 取り込みのときに自動で付いたタグを知らせる文。本人が付けたタグと見分けられるようにする。 */
export function AutoTagNote({ tags }: { tags: string[] }) {
  if (tags.length === 0) return null;
  return <p className="text-sm text-muted-foreground">{tagText(tags)} は、取り込みのときに自動で付いたタグです。外すこともできます。</p>;
}
