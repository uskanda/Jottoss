import { expect, it } from "vitest";
import { fromRepeatForm, scheduleChange, toRepeatForm } from "../web/src/lib/recurrence";
import { jottoss } from "./helpers";

type Json = Record<string, any>;

// 直すダイアログの欄に移して、何も変えずに送り直しても、規則と日付が変わらないことを確かめる。
it.each<[string, Json]>([
  ["daily", { unit: "day" }],
  ["weekdays", { unit: "week", weekdays: [1, 2, 3, 4, 5] }],
  ["weekly", { unit: "week", weekdays: [1, 6], until: "2027-12-31" }],
  ["monthly", { unit: "month", day: 31, lead_days: 5 }],
  ["yearly", { unit: "year", month: 10, day: 31, date_field: "hard_due" }],
  ["interval", { unit: "week", interval: 2, weekdays: [6], anchor: "2026-12-26" }],
  ["interval", { unit: "month", interval: 3, day: 31, anchor: "2026-11-30" }],
  ["interval", { unit: "year", interval: 2, month: 2, day: 29, anchor: "2027-02-28" }],
  ["completion", { unit: "month", interval: 6, basis: "completion" }],
  ["completion", { unit: "year", basis: "completion" }],
])("%s の規則を欄に移して戻しても変わらない: %j", async (kind, recurrence) => {
  const jt = jottoss("2026-12-29T01:00:00Z");
  const task = (await jt.add("x", { recurrence })).body.task;
  const form = toRepeatForm(task, "2026-12-29");
  expect(form.kind).toBe(kind);
  const again = (await jt.patch(task.id, { recurrence: fromRepeatForm(form) })).body.task;
  expect(again).toMatchObject({ recurrence: task.recurrence, hard_due: task.hard_due, soft_target: task.soft_target });
});

it("欄が足りないときは理由を返し、繰り返さないときは null にする", () => {
  const form = toRepeatForm({ recurrence: null, hard_due: null, soft_target: "2026-12-29" }, "2026-12-29");
  expect(fromRepeatForm(form)).toBeNull();
  expect(form.weekdays).toEqual([2]); // 日付の曜日を最初から選んでおく
  expect(fromRepeatForm({ ...form, kind: "weekly", weekdays: [] })).toBe("繰り返す曜日を選んでください。");
  expect(fromRepeatForm({ ...form, kind: "interval", interval: "0" })).toBe("間隔は1以上の数で入れてください。");
});

it("日付を空けて保存すると、繰り返しを残して最初の回の日付を入れ直す", async () => {
  const jt = jottoss("2026-12-29T01:00:00Z");
  const task = (await jt.add("仏花を買う", { recurrence: { unit: "month", day: 19 } })).body.task;
  const change = scheduleChange(task, { hard_due: null, soft_target: null }, toRepeatForm(task));
  expect((await jt.patch(task.id, change as Json)).body.task).toMatchObject({ soft_target: "2027-01-19", recurrence_label: "毎月19日" });
});

it("規則と日付の種類を一緒に変えても、最初の回は規則に合う日になる", async () => {
  const jt = jottoss("2026-12-29T01:00:00Z");
  const task = (await jt.add("家賃を払う", { soft_target: "2026-12-30" })).body.task;
  const form = { ...toRepeatForm(task), kind: "monthly" as const, day: 19, field: "hard_due" as const };
  // 画面は、種類を変えると日付も別の欄に移す
  const change = scheduleChange(task, { hard_due: "2026-12-30", soft_target: null }, form);
  expect((await jt.patch(task.id, change as Json)).body.task).toMatchObject({ hard_due: "2027-01-19", soft_target: null });
  // 本人が日付を選び直したら、その日を使う
  expect(scheduleChange(task, { hard_due: "2027-01-05", soft_target: null }, form)).toMatchObject({ hard_due: "2027-01-05", soft_target: null });
});
