import { env } from "cloudflare:workers";
import { expect, it } from "vitest";
import type { Calendar, CalendarEntry } from "../src/calendar";
import { runDaily } from "../src/daily";
import { jottoss } from "./helpers";

/** Google カレンダーの代わり。置いた予定と、呼ばれた回数を覚える。 */
function fakeCalendar() {
  const events = new Map<string, CalendarEntry>();
  let calls = 0;
  let failing = false;
  const calendar: Calendar = {
    async put(entry) {
      calls++;
      if (failing) throw new Error("Google が応答しない");
      events.set(entry.id, entry);
    },
    async remove(id) {
      calls++;
      if (failing) throw new Error("Google が応答しない");
      events.delete(id);
    },
  };
  return {
    calendar,
    /** カレンダーにある予定の、見出しと日付。 */
    shown: () => [...events.values()].map((e) => ({ summary: e.summary, date: e.date })),
    calls: () => calls,
    setFailing(on: boolean) {
      failing = on;
    },
  };
}

function setup(start = "2026-12-15T01:00:00Z") {
  const google = fakeCalendar();
  const jt = jottoss(start, { calendar: google.calendar });
  return { jt, google };
}

it("ハード期限のあるタスクを入れると、その日に終日の予定ができる", async () => {
  const { jt, google } = setup();

  await jt.add("確定申告を出す", { hard_due: "2027-03-15" });
  await jt.add("期限の無いタスク");
  await jt.add("目安だけのタスク", { soft_target: "2027-01-10" });
  await jt.settle();

  expect(google.shown()).toEqual([{ summary: "確定申告を出す", date: "2027-03-15" }]);
});

it("期限やタイトルを直すと予定も動き、期限を外すと予定が消える", async () => {
  const { jt, google } = setup();
  const id = (await jt.add("確定申告を出す")).body.task.id;
  await jt.settle();
  expect(google.shown()).toEqual([]);

  await jt.patch(id, { hard_due: "2027-03-15" });
  await jt.settle();
  await jt.patch(id, { title: "確定申告を e-Tax で出す", hard_due: "2027-03-14" });
  await jt.settle();
  expect(google.shown()).toEqual([{ summary: "確定申告を e-Tax で出す", date: "2027-03-14" }]);

  await jt.patch(id, { hard_due: null });
  await jt.settle();
  expect(google.shown()).toEqual([]);
});

it("完了にすると予定に印が付き、捨てると予定が消える。取り消すと元に戻る", async () => {
  const { jt, google } = setup();
  const paid = (await jt.add("住民税を払う", { hard_due: "2027-01-31" })).body.task.id;
  const dropped = (await jt.add("セミナーに申し込む", { hard_due: "2027-01-20" })).body.task.id;
  await jt.settle();

  await jt.patch(paid, { status: "done" });
  await jt.patch(dropped, { status: "dropped" });
  await jt.settle();
  expect(google.shown()).toEqual([{ summary: "✓ 住民税を払う", date: "2027-01-31" }]);

  await jt.patch(dropped, { status: "active" });
  await jt.settle();
  expect(google.shown()).toContainEqual({ summary: "セミナーに申し込む", date: "2027-01-20" });
});

it("週次レビューで捨てたタスクの予定も消える", async () => {
  const { jt, google } = setup("2026-12-14T01:00:00Z"); // 月曜
  const id = (await jt.add("年賀状を出す", { hard_due: "2026-12-25" })).body.task.id;
  await jt.patch(id, { status: "someday" });
  await jt.settle();
  expect(google.shown()).toEqual([{ summary: "年賀状を出す", date: "2026-12-25" }]);

  await jt.review();
  expect((await jt.sort(id, "drop")).status).toBe(200);
  await jt.settle();

  expect(google.shown()).toEqual([]);
});

it("カレンダーへの書き込みに失敗しても操作は通り、毎日の処理で追いつく", async () => {
  const { jt, google } = setup();
  google.setFailing(true);

  const created = await jt.add("確定申告を出す", { hard_due: "2027-03-15" });
  await jt.settle();
  expect(created.status).toBe(201);
  expect(google.shown()).toEqual([]);

  google.setFailing(false);
  await runDaily(env, new Date("2026-12-15T18:00:00Z"), google.calendar);

  expect(google.shown()).toEqual([{ summary: "確定申告を出す", date: "2027-03-15" }]);
});

it("変わっていないタスクの予定は書き直さない", async () => {
  const { jt, google } = setup();
  const id = (await jt.add("確定申告を出す", { hard_due: "2027-03-15" })).body.task.id;
  await jt.settle();
  const before = google.calls();

  await jt.patch(id, { memo: "医療費の領収書も" });
  await jt.settle();
  await runDaily(env, new Date("2026-12-15T18:00:00Z"), google.calendar);

  expect(google.calls()).toBe(before);
});

it("連携を設定する前のタスクも、同期を頼むとカレンダーに載る", async () => {
  const before = jottoss("2026-12-15T01:00:00Z");
  await before.add("確定申告を出す", { hard_due: "2027-03-15" });
  expect((await before.call("POST", "/api/calendar/sync")).status).toBe(503);

  const { jt, google } = setup();
  const synced = await jt.call("POST", "/api/calendar/sync");

  expect(synced).toEqual({ status: 200, body: { written: 1, failed: 0 } });
  expect(google.shown()).toEqual([{ summary: "確定申告を出す", date: "2027-03-15" }]);
});
