import { expect, it } from "vitest";
import { jottoss, runCron } from "./helpers";

// 統計と操作記録。決まりは plans/stats-log/decisions.md にある。

const CLAUDE = { "X-Jottoss-Actor": "claude" };
const START = "2026-12-14T01:00:00Z"; // 東京 12-14（月）10:00。2026-W51

it("編集の出来事に、変えた項目と前後の値が残る", async () => {
  const jt = jottoss(START);
  const task = (await jt.add("書類を出す", { tags: ["お金"] })).body.task;
  jt.advanceSeconds(60);
  await jt.patch(task.id, { title: "書類を郵送する", hard_due: "2027-03-15", tags: ["お金", "役所"], memo: null });

  const { events } = (await jt.call("GET", `/api/events?task=${task.id}`)).body;

  expect(events.map((e: { kind: string }) => e.kind)).toEqual(["edited", "created"]);
  expect(events[0]).toMatchObject({ task_id: task.id, title: "書類を郵送する", actor: "user" });
  // 同じ値を書いただけの memo は入らない。
  expect(events[0].changes).toEqual({
    title: { from: "書類を出す", to: "書類を郵送する" },
    hard_due: { from: null, to: "2027-03-15" },
    tags: { from: ["お金"], to: ["お金", "役所"] },
  });
  expect(events[1].changes).toBeNull();
});

it("繰り返しを付けた編集は、規則と出す日の前後も残す", async () => {
  const jt = jottoss(START);
  const task = (await jt.add("燃えるごみ")).body.task;
  await jt.patch(task.id, { recurrence: { unit: "week", weekdays: [4] } });

  const [edited] = (await jt.call("GET", `/api/events?task=${task.id}`)).body.events;

  expect(edited.changes.soft_target).toEqual({ from: null, to: "2026-12-17" });
  expect(edited.changes.recurrence.from).toBeNull();
  expect(edited.changes.recurrence.to).toMatchObject({ unit: "week", weekdays: [4] });
  expect(edited.changes.show_from).toEqual({ from: null, to: "2026-12-17" });
  expect(edited.changes.occurs_on).toBeUndefined();
});

it("提案の承認は、タグの前後を残す", async () => {
  const jt = jottoss(START);
  const task = (await jt.add("歯医者を予約する")).body.task;
  await jt.call("POST", `/api/tasks/${task.id}/suggestions`, { tags: ["健康"] });
  await jt.call("POST", `/api/tasks/${task.id}/suggestions/accept`, { tag: "健康" });

  const [edited] = (await jt.call("GET", `/api/events?task=${task.id}`)).body.events;
  expect(edited.changes).toEqual({ tags: { from: [], to: ["健康"] } });
});

it("操作記録は、行為者・期間・件数で絞れる", async () => {
  const jt = jottoss(START);
  const mine = (await jt.add("本人のタスク")).body.task;
  await jt.call("POST", "/api/tasks", { title: "Claude のタスク" }, CLAUDE);
  jt.advanceDays(2); // 東京 12-16
  await jt.call("PATCH", `/api/tasks/${mine.id}`, { status: "done" }, CLAUDE);

  const by = async (query: string) =>
    (await jt.call("GET", `/api/events${query}`)).body.events.map((e: { title: string; kind: string; actor: string }) => `${e.actor} ${e.kind} ${e.title}`);

  expect(await by("?by=claude")).toEqual(["claude status_changed 本人のタスク", "claude created Claude のタスク"]);
  expect(await by("?by=user")).toEqual(["user created 本人のタスク"]);
  expect(await by("?since=2026-12-16")).toEqual(["claude status_changed 本人のタスク"]);
  expect(await by("?until=2026-12-15")).toHaveLength(2);
  expect(await by("?limit=1")).toHaveLength(1);
  expect((await jt.call("GET", "/api/events?by=someone")).status).toBe(400);
  expect((await jt.call("GET", "/api/events?since=12/16")).status).toBe(400);
  expect((await jt.call("GET", "/api/events?limit=0")).status).toBe(400);
});

it("統計は、週ごとの件数を行為者で分けて、新しい週から返す", async () => {
  const jt = jottoss(START);
  const a = (await jt.add("完了するもの")).body.task;
  const b = (await jt.add("捨てるもの")).body.task;
  await jt.add("寝かせに落ちるもの");
  await jt.call("POST", "/api/tasks", { title: "Claude が入れたもの", hard_due: "2027-01-31" }, CLAUDE);
  await jt.patch(a.id, { status: "done" });
  await jt.call("PATCH", `/api/tasks/${b.id}`, { status: "dropped" }, CLAUDE);

  await runCron("2026-12-21T18:00:00Z"); // 東京 12-22（火）。W52。7日触っていないものが寝かせに落ちる
  jt.setNow("2026-12-23T01:00:00Z");
  const dormant = (await jt.list("?status=dormant")).body.tasks[0];
  await jt.patch(dormant.id, { status: "active" });

  const { weeks } = (await jt.call("GET", "/api/stats?weeks=3")).body;

  expect(weeks.map((w: { week: string; start: string }) => `${w.week} ${w.start}`)).toEqual([
    "2026-W52 2026-12-21",
    "2026-W51 2026-12-14",
    "2026-W50 2026-12-07",
  ]);
  expect(weeks[1]).toMatchObject({
    added: { user: 3, claude: 1, cron: 0 },
    done: { user: 1, claude: 0, cron: 0 },
    dropped: { user: 0, claude: 1, cron: 0 },
    dormant: { user: 0, claude: 0, cron: 0 },
  });
  expect(weeks[0]).toMatchObject({
    added: { user: 0, claude: 0, cron: 0 },
    dormant: { user: 0, claude: 0, cron: 1 },
    revived: { user: 1, claude: 0, cron: 0 },
  });
  expect(weeks[2].added).toEqual({ user: 0, claude: 0, cron: 0 });
});

it("統計は、取り消した完了と、繰り返しの次の回を数えない", async () => {
  const jt = jottoss(START);
  const once = (await jt.add("押し間違えるもの")).body.task;
  await jt.patch(once.id, { status: "done" });
  jt.advanceSeconds(5);
  await jt.patch(once.id, { status: "active" });
  const daily = (await jt.add("毎日のもの", { recurrence: { unit: "day" } })).body.task;
  await jt.patch(daily.id, { status: "done" });

  const [week] = (await jt.call("GET", "/api/stats?weeks=1")).body.weeks;

  expect(week.added.user).toBe(2);
  expect(week.done.user).toBe(1);
});

it("統計の週の数は1から52にする", async () => {
  const jt = jottoss(START);
  expect((await jt.call("GET", "/api/stats")).body.weeks).toHaveLength(8);
  expect((await jt.call("GET", "/api/stats?weeks=0")).status).toBe(400);
  expect((await jt.call("GET", "/api/stats?weeks=53")).status).toBe(400);
});
