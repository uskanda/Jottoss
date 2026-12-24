import type { DeliveryStatus, Memo } from "./types";

// メモの状態と見せ方。スマホのアプリ（docs/android.md の Inbox）と同じ決まりにする。

export type MemoState = "UNPROCESSED" | DeliveryStatus;

export const MEMO_STATE_LABEL: Record<MemoState, string> = {
  UNPROCESSED: "未処理",
  AWAITING_CONFIRMATION: "確認待ち",
  PENDING: "送信待ち",
  SENT: "送信済み",
  FAILED: "失敗",
};

/** 絞り込みのチップの並び。 */
export const MEMO_STATES: readonly MemoState[] = ["UNPROCESSED", "AWAITING_CONFIRMATION", "PENDING", "SENT", "FAILED"];

/** 送信が複数あるメモは、失敗、確認待ち、送信待ち、送信済みの順に優先して1つを出す。 */
const PRIORITY: readonly DeliveryStatus[] = ["FAILED", "AWAITING_CONFIRMATION", "PENDING", "SENT"];

export function memoState(memo: Memo): MemoState {
  return PRIORITY.find((status) => memo.deliveries.some((d) => d.status === status)) ?? "UNPROCESSED";
}

/** 送信済みか、端末の送信待ちを持つメモは、直すことも消すこともできない（サーバーも断る）。 */
export function isLocked(memo: Memo): boolean {
  return memo.deliveries.some((d) => d.status === "SENT" || (d.status === "PENDING" && d.origin !== "SERVER"));
}

const ENTRY_LABEL: Record<string, string> = {
  SHARE: "共有",
  WIDGET: "ウィジェット",
  TILE: "タイル",
  APP: "アプリ",
  WEB: "Web",
};

/** どこから入ったか。共有元のアプリが分かればその名前を出す。 */
export function memoSource(memo: Memo): string {
  return `${memo.sourceApp ?? ENTRY_LABEL[memo.entryPoint] ?? memo.entryPoint}から`;
}

const WHEN = new Intl.DateTimeFormat("ja-JP", { month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" });
const WHEN_WITH_YEAR = new Intl.DateTimeFormat("ja-JP", { year: "numeric", month: "numeric", day: "numeric" });

/** 今年のものは月日と時刻、去年より前は年月日で出す。 */
export function formatWhen(ms: number, now = new Date()): string {
  const date = new Date(ms);
  return date.getFullYear() === now.getFullYear() ? WHEN.format(date) : WHEN_WITH_YEAR.format(date);
}

/** 一覧や確かめる文に出す、本文の短い形。 */
export function memoPreview(memo: Memo, length = 30): string {
  const text = memo.body.replace(/\s+/g, " ").trim();
  if (!text) return memo.attachments.length ? `添付${memo.attachments.length}件のメモ` : "本文のないメモ";
  return text.length > length ? `${text.slice(0, length)}…` : text;
}

/** サーバーが受ける添付の種類と大きさ（src/memos.ts と同じ）。 */
export const ACCEPTED_FILES = "image/*,application/pdf,video/mp4";
export const MAX_ATTACHMENT_BYTES = 26_214_400;

export function acceptsFile(file: File): boolean {
  return file.type.startsWith("image/") || file.type === "application/pdf" || file.type === "video/mp4";
}

export function fileSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)}MB`;
  return `${Math.max(1, Math.round(bytes / 1024))}KB`;
}

export const attachmentUrl = (id: string) => `/api/attachments/${encodeURIComponent(id)}`;

/** メモと添付の id はスマホのアプリと同じく UUID にする。 */
export const newMemoId = () => crypto.randomUUID();
