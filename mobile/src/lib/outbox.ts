import type { NewTask } from "@jottoss/shared";
import { kv } from "./kv";

// 送信待ち。通信できないときに入れたタスクを端末に置き、つながったら送る。Web 版の web/src/lib/outbox.ts と同じ役目。
const KEY = "jottoss-outbox";

const listeners = new Set<() => void>();
let cache: NewTask[] | null = null;

export function readOutbox(): NewTask[] {
  if (cache) return cache;
  try {
    cache = (JSON.parse(kv.get(KEY) ?? "[]") as NewTask[]) ?? [];
  } catch {
    cache = []; // 壊れた中身は空として扱う
  }
  return cache;
}

export function writeOutbox(items: NewTask[]) {
  kv.set(KEY, JSON.stringify(items));
  cache = items;
  for (const listener of listeners) listener();
}

/** useSyncExternalStore で使う。 */
export function onOutboxChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
