"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Moon } from "lucide-react";
import { cn } from "@/lib/utils";
import { useApp } from "./app-provider";
import { LIBRARY_LINKS } from "./bottom-nav";

/**
 * 上の帯。左に名前、右の隅に寝かせの件数を出す。
 * 狭い画面では、メディアとブックマークの一覧を開く図記号も右に置く。下のタブを5つまでにするためである。
 * 広い画面では左の列に並ぶので、ここには出さない。
 */
export function AppHeader() {
  const { dormantCount } = useApp();
  const pathname = usePathname();
  return (
    <header className="mx-auto flex max-w-xl items-center justify-between pt-[env(safe-area-inset-top)]">
      <Link href="/" className="flex h-tap items-center gap-2 rounded-lg pr-2 text-lg font-semibold text-foreground no-underline">
        {/* eslint-disable-next-line @next/next/no-img-element -- 静的書き出しでは next/image の最適化を使わない */}
        <img src="/icon.svg" alt="" width={28} height={28} className="rounded-md" />
        Jottoss
      </Link>
      <div className="flex items-center">
        <nav aria-label="取り込んだもの" className="flex items-center md:hidden">
          {LIBRARY_LINKS.map(({ href, label, icon: Icon }) => {
            const current = pathname === href;
            return (
              <Link
                key={href}
                href={href}
                aria-label={`${label}の一覧を開く`}
                aria-current={current ? "page" : undefined}
                title={label}
                className={cn(
                  "grid size-tap place-items-center rounded-full no-underline transition-colors duration-150 hover:bg-accent/60",
                  current ? "bg-accent text-primary" : "text-muted-foreground",
                )}
              >
                <Icon aria-hidden className="size-5" strokeWidth={current ? 2.25 : 1.75} />
              </Link>
            );
          })}
        </nav>
        <Link
          href="/dormant"
          aria-label={`寝かせの一覧を開く（${dormantCount ?? "-"}件）`}
          className="inline-flex h-tap items-center gap-1.5 rounded-full px-3 text-sm text-muted-foreground no-underline hover:bg-accent/60"
        >
          <Moon aria-hidden className="size-4" />
          寝かせ <span className="tabular-nums">{dormantCount ?? "-"}</span>
        </Link>
      </div>
    </header>
  );
}
