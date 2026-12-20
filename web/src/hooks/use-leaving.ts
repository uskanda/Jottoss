"use client";

import { useCallback, useState } from "react";
import { LEAVE_MS } from "@/components/app/task-row";

/**
 * 一覧から行を消す動き。先に薄くして、LEAVE_MS の後に onGone を呼ぶ。
 * 失敗したときは cancel で元に戻す。
 */
export function useLeaving() {
  const [leaving, setLeaving] = useState<ReadonlySet<string>>(new Set());
  const start = useCallback((id: string) => setLeaving((s) => new Set(s).add(id)), []);
  const cancel = useCallback(
    (id: string) =>
      setLeaving((s) => {
        const next = new Set(s);
        next.delete(id);
        return next;
      }),
    [],
  );
  const finish = useCallback((onGone: () => void) => setTimeout(onGone, LEAVE_MS), []);
  return { leaving, start, cancel, finish };
}
