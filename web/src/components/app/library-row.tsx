"use client";

import { Bookmark as BookmarkIcon, ExternalLink, Film, Image as ImageIcon } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { bookmarkName, bookmarkThumbnailUrl, hostOf, MEDIA_KIND_LABEL, mediaName, mediaTileUrl } from "@/lib/library";
import { formatWhen } from "@/lib/memos";
import { tagText } from "@/lib/tags";
import type { Bookmark, Media } from "@/lib/types";
import { useApp } from "./app-provider";
import { Thumb } from "./thumb";

type RowProps = {
  image: string | null;
  icon: LucideIcon;
  title: string;
  /** タイトルの下に2行まで出す文。 */
  summary?: string;
  meta: string;
  /** 1行に切って出す。全部はダイアログで見られる。 */
  tags: string[];
  badge?: ReactNode;
  onOpen: () => void;
  trailing?: ReactNode;
};

/** 左に小さい画像、右にタイトルと補足を置く1行。押すとダイアログを開く。 */
function Row({ image, icon, title, summary, meta, tags, badge, onOpen, trailing }: RowProps) {
  return (
    <li className="border-b border-border last:border-b-0">
      <div className="flex items-start gap-1">
        <button type="button" onClick={onOpen} className="flex min-h-tap min-w-0 flex-1 items-start gap-3 rounded-lg px-2 py-2 text-left hover:bg-accent/50">
          <Thumb src={image} icon={icon} className="mt-1 size-16 shrink-0 rounded-lg border border-border" />
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="line-clamp-2 break-words [overflow-wrap:anywhere]">
              {badge}
              {title}
              <span className="sr-only"> を開く</span>
            </span>
            {summary && <span className="line-clamp-2 text-sm break-words text-muted-foreground [overflow-wrap:anywhere]">{summary}</span>}
            <span className="text-sm break-words text-muted-foreground [overflow-wrap:anywhere]">{meta}</span>
            {tags.length > 0 && <span className="line-clamp-1 text-sm text-muted-foreground [overflow-wrap:anywhere]">{tagText(tags)}</span>}
          </span>
        </button>
        {trailing}
      </div>
    </li>
  );
}

type ItemProps = {
  /** 開いたものを直したり消したりしたときに、一覧を読み直す。 */
  onChanged: () => void;
  /** ダイアログを開く前に呼ぶ。別のダイアログの中から開くときに、そちらを閉じる。 */
  beforeOpen?: () => void;
  badge?: ReactNode;
};

/** ブックマークの1行。右のボタンは、ダイアログを開かずにページを開く。 */
export function BookmarkRow({ bookmark, onChanged, beforeOpen, badge }: ItemProps & { bookmark: Bookmark }) {
  const { openBookmark } = useApp();
  const meta = [hostOf(bookmark.url), formatWhen(bookmark.createdAt)];
  return (
    <Row
      image={bookmarkThumbnailUrl(bookmark)}
      icon={BookmarkIcon}
      title={bookmark.title.trim() || bookmark.url}
      summary={bookmark.summary.trim() || bookmark.note.trim()}
      meta={meta.join("・")}
      tags={bookmark.tags}
      badge={badge}
      onOpen={() => {
        beforeOpen?.();
        openBookmark(bookmark.id, onChanged);
      }}
      trailing={
        <a
          href={bookmark.url}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`「${bookmarkName(bookmark)}」のページを新しいタブで開く`}
          title="ページを開く"
          className="grid size-tap shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          <ExternalLink aria-hidden className="size-5" />
        </a>
      }
    />
  );
}

/** メディアの1行。「探す」のように、ほかの種類と1つの一覧に並べるときに使う。 */
export function MediaRow({ media, onChanged, beforeOpen, badge }: ItemProps & { media: Media }) {
  const { openMedia } = useApp();
  const video = media.file?.kind === "video";
  const meta = [formatWhen(media.createdAt)];
  if (media.file) meta.push(MEDIA_KIND_LABEL[media.file.kind]);
  return (
    <Row
      image={mediaTileUrl(media)}
      icon={video ? Film : ImageIcon}
      title={mediaName(media, 80)}
      summary={media.title.trim() ? media.note.trim() : undefined}
      meta={meta.join("・")}
      tags={media.tags}
      badge={badge}
      onOpen={() => {
        beforeOpen?.();
        openMedia(media.id, onChanged);
      }}
    />
  );
}
