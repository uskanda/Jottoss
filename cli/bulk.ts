// jt add - の読み方と、jt review に出す「入れた時期」。

/** 標準入力の1行を1件のタイトルにする。前後の空白は落とし、空の行は飛ばす。 */
export function titlesFrom(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((row) => row.trim())
    .filter((row) => row !== "");
}

const TOKYO_OFFSET_MS = 9 * 60 * 60 * 1000;

/**
 * タスクを入れた時期。年と月だけを出す。日数や回数は、責める数字になるので出さない。
 * 同じ読み方を、PWA は web/src/lib/added.ts に持つ。変えるときは両方を直す。
 */
export function addedWhen(createdAt: string): string {
  const tokyo = new Date(Date.parse(createdAt) + TOKYO_OFFSET_MS);
  return `${tokyo.getUTCFullYear()}年${tokyo.getUTCMonth() + 1}月に入れました`;
}
