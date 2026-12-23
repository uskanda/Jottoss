"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Bookmark, CalendarCheck, Folder, Images, ListTodo, Search, StickyNote, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

type NavLink = { href: string; label: string; icon: LucideIcon };

const TABS: NavLink[] = [
  { href: "/", label: "今やる", icon: ListTodo },
  { href: "/inbox", label: "メモ", icon: StickyNote },
  { href: "/search", label: "探す", icon: Search },
  { href: "/projects", label: "プロジェクト", icon: Folder },
  { href: "/review", label: "レビュー", icon: CalendarCheck },
];

/** メモから取り込んだものの一覧。狭い画面では上の帯（AppHeader）に図記号で置き、広い画面では左の列に足す。 */
export const LIBRARY_LINKS: NavLink[] = [
  { href: "/media", label: "メディア", icon: Images },
  { href: "/bookmarks", label: "ブックマーク", icon: Bookmark },
];

/**
 * 下のタブ。項目は5つまでにする。寝かせ・メディア・ブックマークは上の帯から開くので、ここには置かない。
 * 広い画面（md 以上）では、左の列に縦に並べる。列には余裕があるので、メディアとブックマークも並べる。
 */
export function BottomNav() {
  const pathname = usePathname();
  return (
    <nav
      aria-label="画面"
      className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-card/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:inset-y-0 md:right-auto md:w-side-nav md:border-t-0 md:border-r md:pt-[calc(env(safe-area-inset-top)+4rem)] md:pb-0 md:pl-[env(safe-area-inset-left)]"
    >
      <ul className="mx-auto grid h-bottom-nav max-w-xl grid-cols-5 md:mx-0 md:flex md:h-auto md:flex-col md:gap-1 md:px-3">
        {[...TABS, ...LIBRARY_LINKS].map(({ href, label, icon: Icon }, index) => {
          const current = pathname === href;
          return (
            <li
              key={href}
              className={cn(index >= TABS.length && "hidden md:block", index === TABS.length && "md:mt-2 md:border-t md:border-border md:pt-2")}
            >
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
