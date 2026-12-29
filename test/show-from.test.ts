import { expect, it } from "vitest";
import { jottoss, runCron, titles } from "./helpers";

// 繰り返さないタスクの「今やるに出す日」。決まりは plans/dates/decisions.md にある。

const START = "2026-12-01T01:00:00Z"; // 東京 12-01 10:00

it("出す日を決めたタスクは、その日まで今やるに出ず、これから出るものに並ぶ", async () => {
  const jt = jottoss(START);
  const added = await jt.add("年賀状を出す", { show_from: "2026-12-20" });
  expect(added.status).toBe(201);
  expect(added.body.task).toMatchObject({ show_from: "2026-12-20", recurrence: null });

  expect(titles(await jt.list())).toEqual([]);
  expect((await jt.list()).body.upcoming_count).toBe(1);
  expect(titles(await jt.list("?upcoming=1"))).toEqual(["年賀状を出す"]);

  jt.setNow("2026-12-19T15:00:00Z"); // 東京 12-20 00:00
  expect(titles(await jt.list())).toEqual(["年賀状を出す"]);
  expect((await jt.list()).body.upcoming_count).toBe(0);
});

it("出す日は、後から付け、変え、外せる。ほかの項目を直しても残る", async () => {
  const jt = jottoss(START);
  const task = (await jt.add("大掃除の道具を買う")).body.task;

  expect((await jt.patch(task.id, { show_from: "2026-12-25" })).body.task.show_from).toBe("2026-12-25");
  expect((await jt.patch(task.id, { title: "大掃除の洗剤を買う", soft_target: "2026-12-28" })).body.task.show_from).toBe("2026-12-25");
  expect((await jt.patch(task.id, { show_from: "2026-12-26" })).body.task.show_from).toBe("2026-12-26");
  expect((await jt.patch(task.id, { show_from: null })).body.task.show_from).toBeNull();
  expect(titles(await jt.list())).toEqual(["大掃除の洗剤を買う"]);
});

it("出す日は、ハード期限より後にできない。期限を前に動かして追い越したら、出す日が外れる", async () => {
  const jt = jottoss(START);
  const refused = await jt.add("申請を出す", { hard_due: "2026-12-10", show_from: "2026-12-11" });
  expect(refused.status).toBe(400);
  expect(refused.body.error).toContain("ハード期限");

  const task = (await jt.add("申請を出す", { hard_due: "2026-12-10", show_from: "2026-12-10" })).body.task;
  expect(task.show_from).toBe("2026-12-10");
  expect((await jt.patch(task.id, { show_from: "2026-12-12" })).status).toBe(400);
  expect((await jt.patch(task.id, { hard_due: "2026-12-05" })).body.task.show_from).toBeNull();
  expect((await jt.patch(task.id, { show_from: "12/20" })).status).toBe(400);
});

it("繰り返しのタスクの出す日は、直接は決められない。繰り返しを付けると規則の出す日になる", async () => {
  const jt = jottoss(START);
  const refused = await jt.add("燃えるごみ", { recurrence: { unit: "day" }, show_from: "2026-12-05" });
  expect(refused.status).toBe(400);

  const task = (await jt.add("資源ごみ", { show_from: "2026-12-20" })).body.task;
  const repeated = (await jt.patch(task.id, { recurrence: { unit: "week", weekdays: [4] } })).body.task;
  expect(repeated).toMatchObject({ soft_target: "2026-12-03", show_from: "2026-12-03" });
  expect((await jt.patch(task.id, { show_from: "2026-12-02" })).status).toBe(400);
  // 規則をそのまま送り返す画面は、出す日を null で送ってもよい。
  expect((await jt.patch(task.id, { show_from: null, title: "資源ごみを出す" })).status).toBe(200);
  expect((await jt.patch(task.id, { recurrence: null })).body.task.show_from).toBeNull();
});

it("寝かせの7日は、出す日から数える", async () => {
  const jt = jottoss(START);
  await jt.add("先のタスク", { show_from: "2026-12-20" });
  await jt.add("ふつうのタスク");

  await runCron("2026-12-25T18:00:00Z"); // 東京 12-26。出してから6日
  jt.setNow("2026-12-25T18:00:00Z");
  expect(titles(await jt.list())).toEqual(["先のタスク"]);
  expect(titles(await jt.list("?status=dormant"))).toEqual(["ふつうのタスク"]);

  await runCron("2026-12-26T18:00:00Z"); // 東京 12-27。出してから7日
  expect(titles(await jt.list("?status=dormant")).sort()).toEqual(["ふつうのタスク", "先のタスク"]);
});

it("出す日を変えた編集は、記録に前後の値が残る", async () => {
  const jt = jottoss(START);
  const task = (await jt.add("先のタスク")).body.task;
  await jt.patch(task.id, { show_from: "2026-12-20" });
  const [edited] = (await jt.call("GET", `/api/events?task=${task.id}`)).body.events;
  expect(edited.changes).toEqual({ show_from: { from: null, to: "2026-12-20" } });
});
