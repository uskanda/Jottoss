"use client";

import Link from "next/link";
import { Moon } from "lucide-react";
import { useApp } from "./app-provider";

/** 上の帯。左に名前、右の隅に寝かせの件数だけを出す。 */
export function AppHeader() {
  const { dormantCount } = useApp();
  return (
    <header className="mx-auto flex max-w-xl items-center justify-between pt-[env(safe-area-inset-top)]">
      <Link href="/" className="flex h-tap items-center gap-2 rounded-lg pr-2 text-lg font-semibold text-foreground no-underline">
        {/* eslint-disable-next-line @next/next/no-img-element -- 静的書き出しでは next/image の最適化を使わない */}
        <img src="/icon.svg" alt="" width={28} height={28} className="rounded-md" />
        Jottoss
      </Link>
      <Link
        href="/dormant"
        aria-label={`寝かせの一覧を開く（${dormantCount ?? "-"}件）`}
        className="inline-flex h-tap items-center gap-1.5 rounded-full px-3 text-sm text-muted-foreground no-underline hover:bg-accent/60"
      >
        <Moon aria-hidden className="size-4" />
        寝かせ <span className="tabular-nums">{dormantCount ?? "-"}</span>
      </Link>
    </header>
  );
}
