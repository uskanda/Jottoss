"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { CalendarCheck, Folder, ListTodo, Search, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

const TABS: { href: string; label: string; icon: LucideIcon }[] = [
  { href: "/", label: "今やる", icon: ListTodo },
  { href: "/search", label: "探す", icon: Search },
  { href: "/projects", label: "プロジェクト", icon: Folder },
  { href: "/review", label: "レビュー", icon: CalendarCheck },
];

/** 下のタブ。項目は5つまでにする。寝かせは上の隅から開くので、ここには置かない。 */
export function BottomNav() {
  const pathname = usePathname();
  return (
    <nav
      aria-label="画面"
      className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-card/95 pb-[env(safe-area-inset-bottom)] backdrop-blur"
    >
      <ul className="mx-auto grid h-bottom-nav max-w-xl grid-cols-4">
        {TABS.map(({ href, label, icon: Icon }) => {
          const current = pathname === href;
          return (
            <li key={href}>
              <Link
                href={href}
                aria-current={current ? "page" : undefined}
                className={cn(
                  "flex h-full flex-col items-center justify-center gap-0.5 text-xs no-underline transition-colors duration-150",
                  current ? "font-semibold text-primary" : "text-muted-foreground hover:text-foreground",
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
