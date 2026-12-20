import type { NewTask } from "@jottoss/shared";

// 送信待ち。通信できないときに入れたタスクを端末に置き、つながったら送る。
const KEY = "jottoss-outbox";

const EMPTY: NewTask[] = [];
let cache: { raw: string | null; items: NewTask[] } = { raw: null, items: EMPTY };

/** 送信待ちを読む。中身が同じあいだは同じ配列を返す（useSyncExternalStore で使うため）。 */
export function readOutbox(): NewTask[] {
  const raw = localStorage.getItem(KEY);
  if (raw === cache.raw) return cache.items;
  let items = EMPTY;
  try {
    items = (JSON.parse(raw ?? "[]") as NewTask[]) ?? EMPTY;
  } catch {
    // 壊れた中身は空として扱う
  }
  cache = { raw, items };
  return items;
}

export const serverOutbox = (): NewTask[] => EMPTY;

export function writeOutbox(items: NewTask[]) {
  localStorage.setItem(KEY, JSON.stringify(items));
  window.dispatchEvent(new Event(KEY));
}

/** 送信待ちが変わったときに呼ぶ。別のタブでの変更も拾う。 */
export function onOutboxChange(listener: () => void): () => void {
  const onStorage = (e: StorageEvent) => e.key === KEY && listener();
  window.addEventListener(KEY, listener);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(KEY, listener);
    window.removeEventListener("storage", onStorage);
  };
}
