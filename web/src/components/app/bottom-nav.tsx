"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { CalendarCheck, Folder, ListTodo, Search, StickyNote, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

const TABS: { href: string; label: string; icon: LucideIcon }[] = [
  { href: "/", label: "今やる", icon: ListTodo },
  { href: "/inbox", label: "メモ", icon: StickyNote },
  { href: "/search", label: "探す", icon: Search },
  { href: "/projects", label: "プロジェクト", icon: Folder },
  { href: "/review", label: "レビュー", icon: CalendarCheck },
];

/**
 * 下のタブ。項目は5つまでにする。寝かせは上の隅から開くので、ここには置かない。
 * 広い画面（md 以上）では、左の列に縦に並べる。
 */
export function BottomNav() {
  const pathname = usePathname();
  return (
    <nav
      aria-label="画面"
      className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-card/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:inset-y-0 md:right-auto md:w-side-nav md:border-t-0 md:border-r md:pt-[calc(env(safe-area-inset-top)+4rem)] md:pb-0 md:pl-[env(safe-area-inset-left)]"
    >
      <ul className="mx-auto grid h-bottom-nav max-w-xl grid-cols-5 md:mx-0 md:flex md:h-auto md:flex-col md:gap-1 md:px-3">
        {TABS.map(({ href, label, icon: Icon }) => {
          const current = pathname === href;
          return (
            <li key={href}>
              <Link
                href={href}
                aria-current={current ? "page" : undefined}
                className={cn(
                  "flex h-full flex-col items-center justify-center gap-0.5 text-xs no-underline transition-colors duration-150",
                  "md:h-tap md:flex-row md:justify-start md:gap-3 md:rounded-lg md:px-3 md:text-base",
                  current ? "font-semibold text-primary md:bg-accent" : "text-muted-foreground hover:text-foreground md:hover:bg-accent/60",
                )}
              >
                <Icon aria-hidden className="size-5" strokeWidth={current ? 2.25 : 1.75} />
                {label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
