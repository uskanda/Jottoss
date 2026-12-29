// --repeat の文の読み方の受け入れテスト。`node --test cli/` で動かす。
import assert from "node:assert/strict";
import { test } from "node:test";
import { parseRepeat, type Rule } from "./repeat.ts";

const cases: [string, Rule | null][] = [
  ["毎日", { unit: "day" }],
  ["平日", { unit: "week", weekdays: [1, 2, 3, 4, 5] }],
  ["平日毎日", { unit: "week", weekdays: [1, 2, 3, 4, 5] }],
  ["毎週", { unit: "week" }],
  ["毎週土曜", { unit: "week", weekdays: [6] }],
  ["毎週 月・水曜", { unit: "week", weekdays: [1, 3] }],
  ["月曜日と木曜日", { unit: "week", weekdays: [1, 4] }],
  ["日曜", { unit: "week", weekdays: [7] }],
  ["毎月", { unit: "month" }],
  ["毎月19日", { unit: "month", day: 19 }],
  ["毎月２９日", { unit: "month", day: 29 }],
  ["毎月末日", { unit: "month", day: 31 }],
  ["毎年", { unit: "year" }],
  ["毎年10月31日", { unit: "year", month: 10, day: 31 }],
  ["3日ごと", { unit: "day", interval: 3 }],
  ["隔週土曜", { unit: "week", interval: 2, weekdays: [6] }],
  ["2週間ごとの土曜", { unit: "week", interval: 2, weekdays: [6] }],
  ["3ヶ月ごと", { unit: "month", interval: 3 }],
  ["3か月ごとの10日", { unit: "month", interval: 3, day: 10 }],
  ["2年ごと", { unit: "year", interval: 2 }],
  ["完了の6か月後", { unit: "month", interval: 6, basis: "completion" }],
  ["完了から10日後", { unit: "day", interval: 10, basis: "completion" }],
  ["完了の1年後", { unit: "year", interval: 1, basis: "completion" }],
  ["2日おき", null],
  ["毎年31日", null],
  ["毎月10月31日", null],
  ["ときどき", null],
  ["", null],
];

for (const [text, expected] of cases) {
  test(`--repeat 「${text}」は${expected ? "読める" : "断る"}`, () => assert.deepEqual(parseRepeat(text), expected));
}
