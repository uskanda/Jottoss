"use client";

import { useState } from "react";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

type Props = {
  /** 画像の URL。null なら図記号を出す。 */
  src: string | null;
  /** 画像が無いときと、読めなかったときに出す図記号。 */
  icon: LucideIcon;
  /** 画像の説明。隣の文字が同じことを言っているときは空にする。 */
  alt?: string;
  className?: string;
};

/** 枠いっぱいに切り抜いて出す小さい画像。読めなかったときは、枠を残して図記号に代える。 */
export function Thumb({ src, icon: Icon, alt = "", className }: Props) {
  const [failed, setFailed] = useState<string | null>(null);
  const shown = src !== null && failed !== src;
  return (
    <span className={cn("grid place-items-center overflow-hidden bg-muted text-muted-foreground", className)}>
      {shown ? (
        // eslint-disable-next-line @next/next/no-img-element -- 静的書き出しでは next/image の最適化を使わない
        <img src={src} alt={alt} loading="lazy" decoding="async" onError={() => setFailed(src)} className="size-full object-cover" />
      ) : (
        <Icon aria-hidden className="size-6" strokeWidth={1.5} />
      )}
    </span>
  );
}
