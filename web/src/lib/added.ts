const TOKYO_OFFSET_MS = 9 * 60 * 60 * 1000;

/**
 * タスクを入れた時期。年と月だけを出す。日数や回数は、責める数字になるので出さない。
 * 同じ読み方を、CLI は cli/bulk.ts に持つ。変えるときは両方を直す。
 */
export function addedWhen(createdAt: string): string {
  const tokyo = new Date(Date.parse(createdAt) + TOKYO_OFFSET_MS);
  return `${tokyo.getUTCFullYear()}年${tokyo.getUTCMonth() + 1}月に入れました`;
}
