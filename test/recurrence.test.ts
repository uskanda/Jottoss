import { env } from "cloudflare:workers";
import { expect, it } from "vitest";
import type { Calendar, CalendarEntry } from "../src/calendar";
import { jottoss, runCron, titles } from "./helpers";

type Json = Record<string, any>;

// 2026-12-29（火曜）10:00 JST
const START = "2026-12-29T01:00:00Z";

/** 完了にして、次の回を返す。 */
async function finish(jt: ReturnType<typeof jottoss>, id: string): Promise<Json | null> {
  const done = await jt.patch(id, { status: "done" });
  expect(done.status).toBe(200);
  expect(done.body.task.status).toBe("done");
  return done.body.next;
}

/** 今日を day にして繰り返しのタスクを入れ、最初の回の日付と、続けて完了にした後の回の日付を返す。 */
async function dates(recurrence: Json, extra: Json, doneOn: string[]): Promise<(string | null)[]> {
  const jt = jottoss(START);
  const added = await jt.add("繰り返すこと", { recurrence, ...extra });
  expect(added.status).toBe(201);
  let task: Json | null = added.body.task;
  const seen: (string | null)[] = [task!.hard_due ?? task!.soft_target];
  for (const day of doneOn) {
    jt.setNow(`${day}T03:00:00Z`);
    task = await finish(jt, task!.id);
    seen.push(task && (task.hard_due ?? task.soft_target));
    if (!task) break;
  }
  return seen;
}

it.each<[string, Json, string[], (string | null)[]]>([
  ["毎日", { unit: "day" }, ["2026-12-29", "2026-12-30"], ["2026-12-29", "2026-12-30", "2026-12-31"]],
  ["曜日（月・木）", { unit: "week", weekdays: [4, 1] }, ["2026-12-31", "2027-01-04"], ["2026-12-31", "2027-01-04", "2027-01-07"]],
  ["平日毎日", { unit: "week", weekdays: [1, 2, 3, 4, 5] }, ["2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01"], ["2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01", "2027-01-04"]],
  ["毎月19日", { unit: "month", day: 19 }, ["2027-01-19"], ["2027-01-19", "2027-02-19"]],
  ["毎月29日は、2月だけ月末になる", { unit: "month", day: 29 }, ["2027-01-10", "2027-01-29", "2027-02-28"], ["2026-12-29", "2027-01-29", "2027-02-28", "2027-03-29"]],
  ["毎月末日", { unit: "month", day: 31 }, ["2026-12-31", "2027-01-31", "2027-02-28"], ["2026-12-31", "2027-01-31", "2027-02-28", "2027-03-31"]],
  ["毎年10月31日", { unit: "year", month: 10, day: 31 }, ["2027-10-31"], ["2027-10-31", "2028-10-31"]],
  ["毎年2月29日は、平年は28日になる", { unit: "year", month: 2, day: 29 }, ["2027-02-28"], ["2027-02-28", "2028-02-29"]],
  ["基準日から3日ごと", { unit: "day", interval: 3, anchor: "2026-12-28" }, ["2026-12-31"], ["2026-12-31", "2027-01-03"]],
  ["基準日から2週間ごとの土曜", { unit: "week", interval: 2, weekdays: [6], anchor: "2026-12-26" }, ["2027-01-09"], ["2027-01-09", "2027-01-23"]],
  ["基準日から3か月ごと", { unit: "month", interval: 3, anchor: "2026-10-10" }, ["2027-01-10"], ["2027-01-10", "2027-04-10"]],
  ["基準日から2年ごと", { unit: "year", interval: 2, anchor: "2026-05-05" }, ["2028-05-05"], ["2028-05-05", "2030-05-05"]],
])("%s", async (_name, recurrence, doneOn, expected) => {
  expect(await dates(recurrence, {}, doneOn)).toEqual(expected);
});

it("完了した日から数える繰り返しは、予定より早くても遅くても完了した日から数える", async () => {
  const rule = { unit: "month", interval: 6, basis: "completion" };
  expect(await dates(rule, { soft_target: "2026-10-10" }, ["2026-12-31", "2027-05-01"])).toEqual(["2026-10-10", "2027-06-30", "2027-11-01"]);
  expect(await dates({ unit: "day", interval: 10, basis: "completion" }, {}, ["2026-12-30"])).toEqual(["2026-12-29", "2027-01-09"]);
});

it("遅れて完了したときは、過ぎた回を飛ばして今日より後の回にする。早く完了したときは、その次の回にする", async () => {
  expect(await dates({ unit: "month", interval: 3 }, { hard_due: "2026-04-10" }, ["2026-12-29", "2026-12-30"])).toEqual(["2026-04-10", "2027-01-10", "2027-04-10"]);
});

it("終了日を過ぎる回は作らない。終了日の当日は含む", async () => {
  expect(await dates({ unit: "day", until: "2026-12-30" }, {}, ["2026-12-29", "2026-12-30"])).toEqual(["2026-12-29", "2026-12-30", null]);
  const jt = jottoss(START);
  const past = await jt.add("終わっている", { recurrence: { unit: "month", day: 19, until: "2027-01-18" } });
  expect(past.status).toBe(400);
});

it("各回の日付を、ハード期限か目安のどちらにするかを選べる", async () => {
  const jt = jottoss(START);
  const hard = (await jt.add("家賃を払う", { recurrence: { unit: "month", day: 27, date_field: "hard_due" } })).body.task;
  expect(hard).toMatchObject({ hard_due: "2027-01-27", soft_target: null, recurrence: { date_field: "hard_due" } });
  expect(await finish(jt, hard.id)).toMatchObject({ hard_due: "2027-02-27", soft_target: null });

  const soft = (await jt.add("仏花を買う", { recurrence: { unit: "month", day: 19 } })).body.task;
  expect(soft).toMatchObject({ hard_due: null, soft_target: "2027-01-19", recurrence: { date_field: "soft_target" } });

  // 両方を付けたタスクは、間の日数を保って進む
  const both = (await jt.add("四半期会計", { hard_due: "2027-01-10", soft_target: "2027-01-07", recurrence: { unit: "month", interval: 3, date_field: "hard_due" } })).body.task;
  expect(await finish(jt, both.id)).toMatchObject({ hard_due: "2027-04-10", soft_target: "2027-04-07" });
});

it("日付の種類だけを変えると、今ある日付がその欄に移る", async () => {
  const jt = jottoss(START);
  const id = (await jt.add("仏花を買う", { recurrence: { unit: "month", day: 19 } })).body.task.id;
  const moved = (await jt.patch(id, { recurrence: { unit: "month", day: 19, date_field: "hard_due" } })).body.task;
  expect(moved).toMatchObject({ hard_due: "2027-01-19", soft_target: null });
  expect((await jt.patch(id, { recurrence: { ...moved.recurrence, date_field: "soft_target" } })).body.task).toMatchObject({
    hard_due: null,
    soft_target: "2027-01-19",
  });
});

it("次の回は、タイトル・メモ・プロジェクト・タグを引き継ぎ、日付が来るまで今やるに出ない", async () => {
  const jt = jottoss(START);
  const project = (await jt.call("POST", "/api/projects", { name: "家" })).body.project;
  const task = (
    await jt.add("仏花を買う", { memo: "白い花", project_id: project.id, tags: ["買い物"], soft_target: "2026-12-29", recurrence: { unit: "month", day: 19 } })
  ).body.task;
  expect(task.recurrence_label).toBe("毎月19日");
  expect(titles(await jt.list())).toEqual(["仏花を買う"]);

  const next = await finish(jt, task.id);
  expect(next).toMatchObject({
    title: "仏花を買う",
    memo: "白い花",
    project_id: project.id,
    tags: ["買い物"],
    status: "active",
    soft_target: "2027-01-19",
    show_from: "2027-01-19",
    previous_task_id: task.id,
  });

  const home = await jt.list();
  expect(titles(home)).toEqual([]);
  expect(home.body.upcoming_count).toBe(1);
  expect(titles(await jt.list("?upcoming=1"))).toEqual(["仏花を買う"]);
  expect((await jt.call("GET", "/api/projects")).body.projects[0].active_count).toBe(0);

  jt.setNow("2027-01-18T15:00:00Z"); // 1月19日 0:00 JST
  expect(titles(await jt.list())).toEqual(["仏花を買う"]);
  expect((await jt.list()).body.upcoming_count).toBe(0);
});

it("何日か前から今やるに出せる", async () => {
  const jt = jottoss(START);
  await jt.add("住民税を払う", { recurrence: { unit: "month", day: 31, lead_days: 2, date_field: "hard_due" } });
  expect(titles(await jt.list())).toEqual(["住民税を払う"]);
  jt.setNow("2026-12-28T01:00:00Z");
  expect(titles(await jt.list())).toEqual([]);
});

it("完了を取り消すと、触っていない次の回は消え、もう一度完了にしても1件しかできない", async () => {
  const jt = jottoss(START);
  const id = (await jt.add("薬を飲む", { recurrence: { unit: "day" } })).body.task.id;
  await finish(jt, id);
  expect((await jt.patch(id, { status: "active" })).body.task).toMatchObject({ status: "active", soft_target: "2026-12-29", recurrence: { unit: "day" } });
  expect((await jt.list("?status=all")).body.tasks).toHaveLength(1);
  await finish(jt, id);
  expect((await jt.list("?status=all")).body.tasks).toHaveLength(2);
});

it("次の回に触った後で完了を取り消すと、次の回を残し、戻したタスクは繰り返さない", async () => {
  const jt = jottoss(START);
  const id = (await jt.add("薬を飲む", { recurrence: { unit: "day" } })).body.task.id;
  const next = await finish(jt, id);
  jt.advanceSeconds(60);
  await jt.patch(next!.id, { memo: "食後" });
  const restored = await jt.patch(id, { status: "active" });
  expect(restored.body.task).toMatchObject({ status: "active", recurrence: null, show_from: null });
  expect(await finish(jt, id)).toBeNull();
  expect((await jt.list("?status=all")).body.tasks).toHaveLength(2);
});

it("完了を取り消して外れた繰り返しを付け直しても、また完了にできる", async () => {
  const jt = jottoss(START);
  const touched = (await jt.add("薬を飲む", { recurrence: { unit: "day" } })).body.task.id;
  const next = await finish(jt, touched);
  jt.advanceSeconds(60);
  await jt.patch(next!.id, { memo: "食後" });
  await jt.patch(touched, { status: "active" });
  await jt.patch(touched, { recurrence: { unit: "day" } });
  expect(await finish(jt, touched)).not.toBeNull();

  // 完了した回の繰り返しを外してから戻すと、続きは次の回だけが持つ
  const cleared = (await jt.add("体重を量る", { recurrence: { unit: "day" } })).body.task.id;
  const kept = await finish(jt, cleared);
  await jt.patch(cleared, { recurrence: null });
  await jt.patch(cleared, { status: "active" });
  expect((await jt.call("GET", `/api/tasks/${kept!.id}`)).body.task).toMatchObject({ status: "active", recurrence: { unit: "day" } });
  await jt.patch(cleared, { recurrence: { unit: "day" } });
  expect(await finish(jt, cleared)).not.toBeNull();
});

it("基準日を省いた間隔の最初の回は、今日以降で最初に合う日になる", async () => {
  expect(await dates({ unit: "week", interval: 2, weekdays: [1] }, {}, ["2027-01-04"])).toEqual(["2027-01-04", "2027-01-18"]);
  expect(await dates({ unit: "month", interval: 3, day: 10 }, {}, ["2027-01-10"])).toEqual(["2027-01-10", "2027-04-10"]);
  expect(await dates({ unit: "year", interval: 2, month: 1, day: 5 }, {}, ["2027-01-05"])).toEqual(["2027-01-05", "2029-01-05"]);
});

it("日付をずらした後で終了日や出す日だけを変えても、同じ回を重ねない", async () => {
  const jt = jottoss(START);
  const id = (await jt.add("仏花を買う", { recurrence: { unit: "month", day: 19 } })).body.task.id;
  await jt.patch(id, { soft_target: "2027-01-15" });
  await jt.patch(id, { recurrence: { unit: "month", day: 19, lead_days: 3 } });
  jt.setNow("2027-01-15T01:00:00Z");
  expect((await finish(jt, id))!.soft_target).toBe("2027-02-19");
});

it("次の回の規則を変えても、済ませた日には戻らない", async () => {
  const jt = jottoss("2027-01-01T01:00:00Z"); // 金曜
  const id = (await jt.add("薬を飲む", { recurrence: { unit: "day" } })).body.task.id;
  const next = await finish(jt, id);
  expect(next!.soft_target).toBe("2027-01-02");
  const changed = await jt.patch(next!.id, { recurrence: { unit: "week", weekdays: [1, 2, 3, 4, 5] } });
  expect(changed.body.task).toMatchObject({ soft_target: "2027-01-04", show_from: "2027-01-04" });
});

it("捨てると次の回はできず、今やるに戻すと繰り返しが続く", async () => {
  const jt = jottoss(START);
  const id = (await jt.add("洗車", { recurrence: { unit: "week", interval: 2, weekdays: [6] } })).body.task.id;
  expect((await jt.patch(id, { status: "dropped" })).body.next).toBeNull();
  expect((await jt.list("?status=all")).body.tasks).toHaveLength(1);
  await jt.patch(id, { status: "active" });
  expect(await finish(jt, id)).not.toBeNull();
});

it("この回だけ日付をずらしても、次の回は規則の日付に戻り、同じ回を重ねない", async () => {
  const jt = jottoss(START);
  const id = (await jt.add("仏花を買う", { recurrence: { unit: "month", day: 19 } })).body.task.id; // 2027-01-19
  await jt.patch(id, { soft_target: "2027-01-15" });
  jt.setNow("2027-01-15T01:00:00Z");
  const next = await finish(jt, id);
  expect(next!.soft_target).toBe("2027-02-19");
  await jt.patch(next!.id, { soft_target: "2027-02-22" });
  jt.setNow("2027-02-22T01:00:00Z");
  expect((await finish(jt, next!.id))!.soft_target).toBe("2027-03-19");
});

it("後から繰り返しを付け、変え、外せる。日付を両方外すと繰り返しも外れる", async () => {
  const jt = jottoss(START);
  const id = (await jt.add("万年筆の手入れ", { hard_due: "2027-01-05" })).body.task.id;
  const set = (await jt.patch(id, { recurrence: { unit: "month", interval: 2, basis: "completion" } })).body.task;
  expect(set).toMatchObject({ hard_due: "2027-01-05", show_from: "2027-01-05", recurrence_label: "完了の2か月後", recurrence: { date_field: "hard_due" } });

  // ハード期限から目安に移すと、残った欄で繰り返す（Android の編集は2つの日付をいつも送る）
  const moved = (await jt.patch(id, { hard_due: null, soft_target: "2027-01-06" })).body.task;
  expect(moved).toMatchObject({ show_from: "2027-01-06", recurrence: { date_field: "soft_target" } });

  expect((await jt.patch(id, { recurrence: null })).body.task).toMatchObject({ recurrence: null, recurrence_label: null, show_from: null, soft_target: "2027-01-06" });

  await jt.patch(id, { recurrence: { unit: "day" } });
  expect((await jt.patch(id, { hard_due: null, soft_target: null })).body.task).toMatchObject({ recurrence: null, show_from: null });
});

it("規則だけを変えると、合わない日付は規則に合う日へ動く。終わりや出す日だけの変更では動かない", async () => {
  const jt = jottoss(START);
  const id = (await jt.add("仏花を買う", { recurrence: { unit: "month", day: 25 } })).body.task.id;
  const soft = async (body: Json) => (await jt.patch(id, body)).body.task.soft_target;
  expect(await soft({ recurrence: { unit: "month", day: 19 } })).toBe("2027-01-19");
  expect(await soft({ soft_target: "2027-01-20" })).toBe("2027-01-20");
  expect(await soft({ recurrence: { unit: "month", day: 19, until: "2027-12-31", lead_days: 1 } })).toBe("2027-01-20");
  expect(await soft({ soft_target: "2027-02-01", recurrence: { unit: "month", day: 5 } })).toBe("2027-02-01");

  // 日付のあるタスクに付けたときは、その日付以降の最初の回にする。過ぎた日付なら今日から探す
  const later = (await jt.add("洗車", { hard_due: "2027-03-01" })).body.task.id;
  expect((await jt.patch(later, { recurrence: { unit: "week", weekdays: [6] } })).body.task.hard_due).toBe("2027-03-06");
  const overdue = (await jt.add("期限チェック", { hard_due: "2026-10-10" })).body.task.id;
  expect((await jt.patch(overdue, { recurrence: { unit: "month", day: 29 } })).body.task.hard_due).toBe("2026-12-29");
});

it("完了と同時に直した内容も、次の回に引き継ぐ", async () => {
  const jt = jottoss(START);
  const id = (await jt.add("薬を飲む", { tags: ["古い"], recurrence: { unit: "day" } })).body.task.id;
  const done = await jt.patch(id, { title: "朝の薬を飲む", tags: ["健康"], status: "done" });
  expect(done.body.next).toMatchObject({ title: "朝の薬を飲む", tags: ["健康"] });
});

it("読めない規則は断る", async () => {
  const jt = jottoss(START);
  const bad = [
    "毎日",
    { unit: "hour" },
    { unit: "day", interval: 0 },
    { unit: "day", interval: 1.5 },
    { unit: "week", weekdays: [] },
    { unit: "week", weekdays: [8] },
    { unit: "day", weekdays: [1] },
    { unit: "month", day: 32 },
    { unit: "year", month: 2, day: 30 },
    { unit: "year", day: 3 },
    { unit: "day", basis: "いつか" },
    { unit: "month", day: 3, basis: "completion" },
    { unit: "day", until: "2027-02-30" },
    { unit: "day", lead_days: -1 },
    { unit: "day", date_field: "due" },
    { unit: "day", every: 2 },
  ];
  for (const recurrence of bad) {
    const reply = await jt.add("だめなもの", { recurrence });
    expect([JSON.stringify(recurrence), reply.status]).toEqual([JSON.stringify(recurrence), 400]);
    expect(reply.body.error).toBeTruthy();
  }
  expect((await jt.list("?status=all")).body.tasks).toEqual([]);
});

it("規則を日本語の短い文で返す", async () => {
  const jt = jottoss(START);
  const label = async (recurrence: Json, extra: Json = {}) => (await jt.add("x", { recurrence, ...extra })).body.task.recurrence_label;
  expect(await label({ unit: "day" })).toBe("毎日");
  expect(await label({ unit: "day", interval: 3 })).toBe("3日ごと");
  expect(await label({ unit: "week", weekdays: [1, 2, 3, 4, 5] })).toBe("平日毎日");
  expect(await label({ unit: "week", weekdays: [3, 1] })).toBe("毎週 月・水曜");
  expect(await label({ unit: "week", interval: 2, weekdays: [6] })).toBe("2週間ごとの土曜");
  expect(await label({ unit: "month", day: 31 })).toBe("毎月末日");
  expect(await label({ unit: "month", interval: 3 }, { hard_due: "2027-01-10" })).toBe("3か月ごとの10日");
  expect(await label({ unit: "year", month: 10, day: 31 })).toBe("毎年10月31日");
  expect(await label({ unit: "year", basis: "completion" })).toBe("完了の1年後");
  expect(await label({ unit: "day", until: "2027-03-31" })).toBe("毎日（2027-03-31まで）");
});

it("出す前の回は寝かせに移らず、目安の日から7日触らないと寝かせに移る", async () => {
  const jt = jottoss(START);
  const id = (await jt.add("仏花を買う", { recurrence: { unit: "month", day: 19 } })).body.task.id;
  const status = async () => (await jt.call("GET", `/api/tasks/${id}`)).body.task.status;
  await runCron("2027-01-17T18:00:00Z");
  expect(await status()).toBe("active");
  await runCron("2027-01-24T18:00:00Z"); // 1月25日 JST。目安から6日
  expect(await status()).toBe("active");
  await runCron("2027-01-25T18:00:00Z"); // 1月26日 JST。目安から7日
  expect(await status()).toBe("dormant");

  // 寝かせたものを完了にしても、繰り返しは続く
  jt.setNow("2027-01-27T01:00:00Z");
  expect((await finish(jt, id))!.soft_target).toBe("2027-02-19");
});

it("検索では、次の回ができた完了済みの回を出さない。状態を指定すれば見られる", async () => {
  const jt = jottoss(START);
  const id = (await jt.add("薬を飲む", { recurrence: { unit: "day" } })).body.task.id;
  const next = await finish(jt, id);
  const found = (reply: { body: Json }) => reply.body.tasks.map((t: Json) => t.id);
  expect(found(await jt.list("?q=薬"))).toEqual([next!.id]);
  expect(found(await jt.call("GET", "/api/search?q=薬"))).toEqual([next!.id]);
  expect(found(await jt.list("?q=薬&status=done"))).toEqual([id]);
  expect((await jt.list("?q=薬&status=all")).body.tasks).toHaveLength(2);
});

function fakeCalendar(onPut: (entry: CalendarEntry) => Promise<void> = async () => {}) {
  const events = new Map<string, CalendarEntry>();
  const calendar: Calendar = {
    async put(entry) {
      events.set(entry.id, entry);
      await onPut(entry);
    },
    async remove(id) {
      events.delete(id);
    },
  };
  return { calendar, shown: () => [...events.values()].map((e) => `${e.date} ${e.summary}`).sort() };
}

it("カレンダーには次の1回だけを載せ、完了した回は印を付けて残す。取り消すと次の回の予定は消える", async () => {
  const google = fakeCalendar();
  const jt = jottoss(START, { calendar: google.calendar });
  const id = (await jt.add("家賃を払う", { hard_due: "2026-12-29", recurrence: { unit: "month", day: 27 } })).body.task.id;
  await jt.settle();
  await finish(jt, id);
  await jt.settle();
  expect(google.shown()).toEqual(["2026-12-29 ✓ 家賃を払う", "2027-01-27 家賃を払う"]);

  await jt.patch(id, { status: "active" });
  await jt.settle();
  expect(google.shown()).toEqual(["2026-12-29 家賃を払う"]);
});

it("予定を消した後に次の回が残ったら、次の同期で予定を書き直す", async () => {
  const google = fakeCalendar();
  const remove = google.calendar.remove;
  let nextId = "";
  // 予定を消している間に、次の回が直された場面を作る。
  google.calendar.remove = async (id) => {
    await remove(id);
    await env.DB.prepare("UPDATE task SET memo = '直した', updated_at = '2026-12-29T09:00:00.000Z' WHERE id = ?").bind(nextId).run();
  };
  const jt = jottoss(START, { calendar: google.calendar });
  const id = (await jt.add("家賃を払う", { hard_due: "2026-12-29", recurrence: { unit: "month", day: 27 } })).body.task.id;
  nextId = (await finish(jt, id))!.id;
  await jt.settle();
  await jt.patch(id, { status: "active" });
  await jt.settle();
  await jt.call("POST", "/api/calendar/sync");
  expect(google.shown()).toEqual(["2026-12-29 家賃を払う", "2027-01-27 家賃を払う"]);
});

it("予定を書いている間に次の回が消えたら、その予定も消す", async () => {
  // 予定を書き終える直前に、タスクが消えた場面を作る。
  const google = fakeCalendar(async (entry) => {
    if (entry.date !== "2027-01-27") return;
    await env.DB.batch([
      env.DB.prepare("DELETE FROM task_event WHERE task_id = ?").bind(entry.taskId),
      env.DB.prepare("DELETE FROM task WHERE id = ?").bind(entry.taskId),
    ]);
  });
  const jt = jottoss(START, { calendar: google.calendar });
  const id = (await jt.add("家賃を払う", { hard_due: "2026-12-29", recurrence: { unit: "month", day: 27 } })).body.task.id;
  await finish(jt, id);
  await jt.settle();
  expect(google.shown()).toEqual(["2026-12-29 ✓ 家賃を払う"]);
});
