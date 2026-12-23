"use client";

import type { ReactNode } from "react";
import { tagText } from "@/lib/tags";
import { formatWhen, isLocked, MEMO_STATE_LABEL, memoSource, memoState } from "@/lib/memos";
import type { Memo } from "@/lib/types";
import { cn } from "@/lib/utils";
import { useApp } from "./app-provider";

type Props = {
  memo: Memo;
  /** このメモから作ったタスクの id。あれば「ToDo済み」と出す。 */
  taskId?: string | null;
  /** このメモから作ったメディアとブックマークの数。あれば行に出す。中身はメモを開くと見られる。 */
  mediaCount?: number;
  bookmarkCount?: number;
  /** 開いたメモを直したり消したりしたときに、一覧を読み直す。 */
  onChanged: () => void;
  trailing?: ReactNode;
  badge?: ReactNode;
  leaving?: boolean;
};

/** メモの1行。本文は4行まで出し、押すとメモのダイアログを開く。 */
export function MemoRow({ memo, taskId, mediaCount = 0, bookmarkCount = 0, onChanged, trailing, badge, leaving = false }: Props) {
  const { openMemo } = useApp();
  const state = memoState(memo);
  const meta = [formatWhen(memo.createdAt), memoSource(memo)];
  if (memo.attachments.length) meta.push(`添付${memo.attachments.length}件`);
  if (mediaCount) meta.push(`メディア${mediaCount}件`);
  if (bookmarkCount) meta.push(`ブックマーク${bookmarkCount}件`);
  if (memo.tags.length) meta.push(tagText(memo.tags));
  if (state !== "UNPROCESSED") meta.push(MEMO_STATE_LABEL[state]);
  if (taskId) meta.push("ToDo済み");
  return (
    <li
      className={cn(
        "border-b border-border transition-opacity duration-300 last:border-b-0",
        leaving && "pointer-events-none opacity-0",
      )}
    >
      <div className="flex items-start gap-1">
        <button
          type="button"
          onClick={() => openMemo(memo.id, onChanged)}
          className="flex min-h-tap min-w-0 flex-1 flex-col items-start gap-0.5 rounded-lg px-2 py-2 text-left hover:bg-accent/50"
        >
          <span className="line-clamp-4 break-words whitespace-pre-line [overflow-wrap:anywhere]">
            {badge}
            {memo.body.trim() || <span className="text-muted-foreground">（本文なし）</span>}
            <span className="sr-only"> を開く</span>
          </span>
          <span className="text-sm text-muted-foreground">
            {meta.join("・")}
            {isLocked(memo) && <span className="sr-only">。送信を始めたので直せません</span>}
          </span>
        </button>
        {trailing}
      </div>
    </li>
  );
}
