// 日付の境界はすべて Asia/Tokyo で数える。Asia/Tokyo に夏時間は無く、常に UTC+9 である。
const TOKYO_OFFSET_MS = 9 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** 時刻を東京の日付 YYYY-MM-DD にする。 */
export function tokyoDate(at: Date): string {
  return new Date(at.getTime() + TOKYO_OFFSET_MS).toISOString().slice(0, 10);
}

/** 東京の日付 YYYY-MM-DD に days 日を足す。 */
export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/** 東京の日付 YYYY-MM-DD が始まる時刻。 */
export function tokyoDayStart(date: string): Date {
  return new Date(Date.parse(`${date}T00:00:00Z`) - TOKYO_OFFSET_MS);
}

/**
 * 東京の日付で数えて days 日以上前かを分ける境目の時刻を ISO 8601 で返す。
 * この時刻より前に起きたことは、now の東京の日付から days 日以上前の日付に起きている。
 */
export function daysAgoBoundary(now: Date, days: number): string {
  return tokyoDayStart(addDays(tokyoDate(now), 1 - days)).toISOString();
}

/** 東京の日付で数えた ISO 週（月曜始まり）。例: 2026-W51 */
export function isoWeek(at: Date): string {
  const date = new Date(`${tokyoDate(at)}T00:00:00Z`);
  const weekday = (date.getUTCDay() + 6) % 7; // 月曜 = 0
  const thursday = new Date(date.getTime() + (3 - weekday) * DAY_MS); // ISO 週の年は木曜で決まる
  const year = thursday.getUTCFullYear();
  const week = Math.floor((thursday.getTime() - Date.UTC(year, 0, 1)) / DAY_MS / 7) + 1;
  return `${year}-W${String(week).padStart(2, "0")}`;
}
