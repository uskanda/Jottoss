import { expect, it } from "vitest";
import { jottoss, titles } from "./helpers";

// 繰り返しの「この回を飛ばす」。決まりは plans/dates/decisions.md にある。

const START = "2026-12-01T01:00:00Z"; // 東京 12-01（火）10:00
const skip = (jt: ReturnType<typeof jottoss>, id: string, body = {}) => jt.call("POST", `/api/tasks/${id}/skip`, body);

it("この回を飛ばすと、完了の記録を作らずに、同じタスクの日付が次の回へ進む", async () => {
  const jt = jottoss(START);
  const task = (await jt.add("燃えるごみ", { recurrence: { unit: "week", weekdays: [4] } })).body.task;
  expect(task.soft_target).toBe("2026-12-03");
  jt.setNow("2026-12-03T01:00:00Z");

  const skipped = await skip(jt, task.id);

  expect(skipped.status).toBe(200);
  expect(skipped.body.task).toMatchObject({ id: task.id, status: "active", soft_target: "2026-12-10", occurs_on: "2026-12-10", show_from: "2026-12-10" });
  expect(titles(await jt.list())).toEqual([]);
  expect(titles(await jt.list("?upcoming=1"))).toEqual(["燃えるごみ"]);
  expect(titles(await jt.list("?status=done"))).toEqual([]);
  const { weeks } = (await jt.call("GET", "/api/stats?weeks=1")).body;
  expect(weeks[0].done.user).toBe(0);
  expect(weeks[0].added.user).toBe(1);
});

it("飛ばしたのは元に戻せる。戻すと、完了にしたときの次の回も元のとおりになる", async () => {
  const jt = jottoss(START);
  const task = (await jt.add("燃えるごみ", { hard_due: "2026-12-03", soft_target: "2026-12-02", recurrence: { unit: "week", weekdays: [4] } })).body.task;
  await skip(jt, task.id);

  const back = await skip(jt, task.id, { undo: true });

  expect(back.status).toBe(200);
  expect(back.body.task).toMatchObject({ hard_due: "2026-12-03", soft_target: "2026-12-02", occurs_on: "2026-12-03", show_from: "2026-12-02" });
  // 2回は戻せない。
  expect((await skip(jt, task.id, { undo: true })).status).toBe(409);
  const done = await jt.patch(task.id, { status: "done" });
  expect(done.body.next).toMatchObject({ hard_due: "2026-12-10", soft_target: "2026-12-09" });
});

it("飛ばした後に日付を直したら、元に戻せない", async () => {
  const jt = jottoss(START);
  const task = (await jt.add("燃えるごみ", { recurrence: { unit: "week", weekdays: [4] } })).body.task;
  await skip(jt, task.id);
  await jt.patch(task.id, { soft_target: "2026-12-11" });

  expect((await skip(jt, task.id, { undo: true })).status).toBe(409);
});

it("飛ばすのは繰り返しの、終わっていないタスクだけ。最後の回は飛ばせない", async () => {
  const jt = jottoss(START);
  const once = (await jt.add("単発")).body.task;
  expect((await skip(jt, once.id)).status).toBe(409);
  expect((await skip(jt, "01JGABCDEFGHJKMNPQRSTVWXYZ")).status).toBe(404);

  const last = (await jt.add("最後の回", { recurrence: { unit: "day", until: "2026-12-01" } })).body.task;
  const refused = await skip(jt, last.id);
  expect(refused.status).toBe(409);
  expect(refused.body.error).toContain("最後の回");

  const daily = (await jt.add("毎日", { recurrence: { unit: "day" } })).body.task;
  await jt.patch(daily.id, { status: "dropped" });
  expect((await skip(jt, daily.id)).status).toBe(409);
  expect((await skip(jt, last.id, { undo: "yes" })).status).toBe(400);
});

it("完了した日から数える繰り返しは、今日から間隔の分だけ先へ進む", async () => {
  const jt = jottoss(START);
  const task = (await jt.add("万年筆を洗う", { soft_target: "2026-11-20", recurrence: { unit: "month", interval: 2, basis: "completion" } })).body.task;
  expect((await skip(jt, task.id)).body.task.soft_target).toBe("2027-02-01");
});

it("飛ばしたことは、記録に前後の日付が残る", async () => {
  const jt = jottoss(START);
  const task = (await jt.add("燃えるごみ", { recurrence: { unit: "week", weekdays: [4] } })).body.task;
  await jt.call("POST", `/api/tasks/${task.id}/skip`, {}, { "X-Jottoss-Actor": "claude" });

  const [event] = (await jt.call("GET", `/api/events?task=${task.id}`)).body.events;
  expect(event).toMatchObject({ kind: "edited", actor: "claude" });
  expect(event.changes).toEqual({
    skipped: { from: "2026-12-03", to: "2026-12-10" },
    soft_target: { from: "2026-12-03", to: "2026-12-10" },
    occurs_on: { from: "2026-12-03", to: "2026-12-10" },
    show_from: { from: "2026-12-03", to: "2026-12-10" },
  });
});

it("飛ばすとメモ欄のチェックが外れ、元に戻すとチェックも戻る", async () => {
  const jt = jottoss(START);
  const memo = "- [x] 袋を出す\n- [ ] 缶を出す";
  const task = (await jt.add("燃えるごみ", { memo, recurrence: { unit: "week", weekdays: [4] } })).body.task;

  const skipped = await skip(jt, task.id);
  expect(skipped.body.task.memo).toBe("- [ ] 袋を出す\n- [ ] 缶を出す");

  const undone = await skip(jt, task.id, { undo: true });
  expect(undone.body.task.memo).toBe(memo);
});
