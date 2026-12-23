"use client";

import { Film, Image as ImageIcon, Play } from "lucide-react";
import { MEDIA_KIND_LABEL, mediaName, mediaTileUrl } from "@/lib/library";
import type { Media } from "@/lib/types";
import { useApp } from "./app-provider";
import { Thumb } from "./thumb";

/** メディアの正方形のタイル。押すと大きく見るダイアログを開く。動画には隅に印を付ける。 */
export function MediaTile({ media, onChanged }: { media: Media; onChanged: () => void }) {
  const { openMedia } = useApp();
  const video = media.file?.kind === "video";
  const image = mediaTileUrl(media);
  const kind = media.file ? MEDIA_KIND_LABEL[media.file.kind] : "メディア";
  return (
    <button
      type="button"
      onClick={() => openMedia(media.id, onChanged)}
      aria-label={`${kind}「${mediaName(media)}」を開く`}
      className="relative block aspect-square w-full overflow-hidden rounded-lg border border-border transition-opacity duration-150 hover:opacity-90 active:opacity-80"
    >
      <Thumb src={image} icon={video ? Film : ImageIcon} className="size-full" />
      {video && (
        <span aria-hidden className="absolute right-1 bottom-1 grid size-6 place-items-center rounded-full bg-background/85 text-foreground">
          <Play className="size-3.5 fill-current" />
        </span>
      )}
      {/* 画像の無い動画は、何の動画かが分かるように名前を出す。 */}
      {!image && (
        <span aria-hidden className="absolute inset-x-1.5 bottom-1 line-clamp-2 pr-7 text-left text-xs leading-snug text-muted-foreground [overflow-wrap:anywhere]">
          {mediaName(media, 24)}
        </span>
      )}
    </button>
  );
}
