"use client";

import { ChevronDown, Tag } from "lucide-react";
import { useCallback, useEffect, useId, useState, type ReactNode } from "react";
import { useForegroundRefresh } from "@/hooks/use-foreground-refresh";
import { api } from "@/lib/api";
import { createReadOrder } from "@/lib/read-order";
import type { TagCount } from "@/lib/types";
import { cn } from "@/lib/utils";
import { ToggleChip } from "./toggle-chip";

type Props = {
  kind: "media" | "bookmark";
  /** 選んでいるタグ。null は絞り込まない。 */
  value: string | null;
  onChange: (tag: string | null) => void;
  /** 一覧を読み直すたびに変える値。消したり直したりした後で、タグの数も読み直す。 */
  refresh: unknown;
  /** タグのボタンと同じ行に並べる、ほかの絞り込み。 */
  children?: ReactNode;
};

/**
 * タグで絞り込む。取り込みが付けるタグは数が多くなるので、ふだんは畳んでおき、ボタンを押すと付いた数の多い順に出す。
 * 畳んでいても、選んでいるタグはボタンに出す。タグが1つも無ければボタンを出さない。
 */
export function TagFilter({ kind, value, onChange, refresh, children }: Props) {
  const panelId = useId();
  const [tags, setTags] = useState<TagCount[]>([]);
  const [expanded, setExpanded] = useState(false);
  const [order] = useState(createReadOrder);

  // タグは後から出す。読めなくても、一覧は見られる。
  const load = useCallback(() => {
    const turn = order.start();
    return api.listTags(kind).then(({ tags }) => {
      if (turn.apply()) setTags([...tags].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "ja")));
    });
  }, [kind, order]);
  useEffect(() => {
    load().catch(() => {});
  }, [load, refresh]);
  useForegroundRefresh(load, () => {});

  // 選んでいるタグは、もう付いたものが無くても出す。外せるようにするためである。
  const shown = value && !tags.some((t) => t.name === value) ? [...tags, { name: value, count: 0 }] : tags;
  const hasTags = shown.length > 0;
  if (!hasTags && !children) return null;

  return (
    <div className="pb-2">
      <div className="flex flex-wrap items-center gap-2">
        {children}
        {hasTags && (
          <button
            type="button"
            aria-expanded={expanded}
            aria-controls={panelId}
            onClick={() => setExpanded((now) => !now)}
            className={cn(
              "inline-flex h-tap max-w-full items-center gap-1.5 rounded-full border px-4 text-sm transition-colors duration-150",
              value
                ? "border-primary bg-accent font-medium text-accent-foreground"
                : "border-border bg-card text-muted-foreground hover:bg-accent/60",
            )}
          >
            <Tag aria-hidden className="size-4 shrink-0" />
            {/* 狭い画面でも種類のチップと1行に収まるよう、見える文字は短くする。 */}
            <span className="truncate">{value ? `#${value}` : "タグ"}</span>
            <span className="sr-only">
              {value ? "で絞り込んでいます。" : "で絞り込む。"}タグの一覧を{expanded ? "畳む" : "開く"}
            </span>
            <ChevronDown aria-hidden className={cn("size-4 shrink-0 transition-transform duration-150", expanded && "rotate-180")} />
          </button>
        )}
      </div>
      {hasTags && (
        <div id={panelId} role="group" aria-label="タグで絞り込む" hidden={!expanded} className={cn("flex-wrap gap-2 pt-2", expanded && "flex")}>
          <ToggleChip pressed={value === null} onClick={() => onChange(null)}>
            すべてのタグ
          </ToggleChip>
          {shown.map((tag) => (
            <ToggleChip key={tag.name} pressed={value === tag.name} onClick={() => onChange(value === tag.name ? null : tag.name)}>
              #{tag.name}
              <span className="ml-1.5 tabular-nums opacity-80">
                {tag.count}
                <span className="sr-only">件</span>
              </span>
            </ToggleChip>
          ))}
        </div>
      )}
    </div>
  );
}
