"use client";

import { useCallback } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

/**
 * 一覧の絞り込みを URL の引数に置く。リンクで同じ絞り込みを開けるようにするためである。
 * 値を null か空にすると、その引数を消す。
 */
export function useUrlParams() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const set = useCallback(
    (changes: Record<string, string | null>) => {
      const next = new URLSearchParams(params);
      for (const [name, value] of Object.entries(changes)) {
        if (value) next.set(name, value);
        else next.delete(name);
      }
      // 絞り込みを変えても、読んでいた位置は動かさない。
      router.replace(next.size ? `${pathname}?${next}` : pathname, { scroll: false });
    },
    [router, pathname, params],
  );
  return { params, set };
}
