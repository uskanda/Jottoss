import { expect, it } from "vitest";
import { uncheckAll } from "../src/domain/checklist";
import { appendCheck, formatMemo, parseMemo, progress, replaceLines, toBlocks } from "../web/src/lib/checklist";
import { jottoss } from "./helpers";

// メモ欄のチェックリスト。決まりは plans/memo-checklist/decisions.md にある。

const MEMO = ["持ち物", "- [ ] パスポート", "- [x] 充電器", "  * [X] 変換プラグ", "", "- [ ]", "- 箇条書きはそのまま", "-[ ] 空白が無いものも文"].join("\n");

it("「- [ ]」「- [x]」で始まる行だけを、チェックの項目として読む", () => {
  expect(parseMemo(MEMO).map((l) => (l.kind === "check" ? `${l.checked ? "済" : "未"}:${l.text}` : `文:${l.text}`))).toEqual([
    "文:持ち物",
    "未:パスポート",
    "済:充電器",
    "済:変換プラグ",
    "文:",
    "未:",
    "文:- 箇条書きはそのまま",
    "文:-[ ] 空白が無いものも文",
  ]);
});

it("読んで書き戻しても、文字は変わらない（大文字の X だけ小文字になる）", () => {
  expect(formatMemo(parseMemo(MEMO))).toBe(MEMO.replace("[X]", "[x]"));
  expect(formatMemo(parseMemo(""))).toBe("");
  expect(formatMemo(parseMemo("ふつうの文\n2行目"))).toBe("ふつうの文\n2行目");
});

it("続いた文の行は1つの欄に、チェックの項目は1行ずつに分ける", () => {
  expect(toBlocks(parseMemo(MEMO)).map((b) => `${b.kind}@${b.start}+${b.count}`)).toEqual([
    "text@0+1",
    "check@1+1",
    "check@2+1",
    "check@3+1",
    "text@4+1",
    "check@5+1",
    "text@6+2",
  ]);
  expect(toBlocks(parseMemo(""))).toEqual([{ kind: "text", start: 0, count: 1, text: "" }]);
});

it("項目を足すと最後に付く。最後が空の行なら、その行が項目になる", () => {
  expect(formatMemo(appendCheck(parseMemo("")).lines)).toBe("- [ ]");
  expect(formatMemo(appendCheck(parseMemo("持ち物")).lines)).toBe("持ち物\n- [ ]");
  expect(appendCheck(parseMemo("持ち物\n")).line).toBe(1);
  expect(formatMemo(appendCheck(parseMemo("- [x] a")).lines)).toBe("- [x] a\n- [ ]");
});

it("行を全部消すと、空の文の行が1つ残る", () => {
  expect(replaceLines(parseMemo("- [ ] a"), 0, 1, [])).toEqual([{ kind: "text", text: "" }]);
});

it("項目の数と済んだ数を数える", () => {
  expect(progress(MEMO)).toEqual({ done: 2, total: 4 });
  expect(progress("ふつうの文")).toBeNull();
  expect(progress(null)).toBeNull();
});

it("チェックをすべて外す", () => {
  expect(uncheckAll(MEMO)).toBe(MEMO.replace("[x]", "[ ]").replace("[X]", "[ ]"));
  expect(uncheckAll("- [x]done と - [x] 文の途中")).toBe("- [x]done と - [x] 文の途中");
});

it("繰り返しの次の回は、メモ欄のチェックを外して始まる。完了した回のチェックは残る", async () => {
  const jt = jottoss("2026-12-01T01:00:00Z");
  const memo = "- [x] 鍵\n- [ ] 財布\n持ち物を確かめる";
  const task = (await jt.add("出かける前の確認", { memo, recurrence: { unit: "day" } })).body.task;

  const done = await jt.patch(task.id, { status: "done" });

  expect(done.body.task.memo).toBe(memo);
  expect(done.body.next.memo).toBe("- [ ] 鍵\n- [ ] 財布\n持ち物を確かめる");
});
