import { expect, it } from "vitest";
import { jottoss } from "./helpers";

// タイトルの日付の語を、期限か目安の候補として出す。決まりは plans/dates/decisions.md にある。

const START = "2026-12-30T01:00:00Z"; // 東京 12-30（水）10:00

it("タイトルに日付の語があると候補が付く。日付は確定せず、タイトルも書き換えない", async () => {
  const jt = jottoss(START);
  const soft = (await jt.add("金曜に資料を送る")).body.task;
  const hard = (await jt.add("来週金曜までに見積もりを出す")).body.task;
  const none = (await jt.add("牛乳を買う")).body.task;

  expect(soft).toMatchObject({
    title: "金曜に資料を送る",
    hard_due: null,
    soft_target: null,
    date_suggestion: { field: "soft_target", date: "2027-01-01", phrase: "金曜" },
  });
  expect(hard.date_suggestion).toEqual({ field: "hard_due", date: "2027-01-08", phrase: "来週金曜" });
  expect(none.date_suggestion).toBeNull();
  // 日が変わっても、書いた日を基準にした候補のままである。
  jt.advanceDays(3);
  expect((await jt.call("GET", `/api/tasks/${soft.id}`)).body.task.date_suggestion.date).toBe("2027-01-01");
});

it("候補を付けると、その欄に日付が入り、候補は消える", async () => {
  const jt = jottoss(START);
  const task = (await jt.add("来週金曜までに見積もりを出す")).body.task;

  const accepted = await jt.call("POST", `/api/tasks/${task.id}/date-suggestion/accept`);

  expect(accepted.status).toBe(200);
  expect(accepted.body.task).toMatchObject({ hard_due: "2027-01-08", soft_target: null, date_suggestion: null, title: "来週金曜までに見積もりを出す" });
  expect((await jt.call("POST", `/api/tasks/${task.id}/date-suggestion/accept`)).status).toBe(404);
  const [event] = (await jt.call("GET", `/api/events?task=${task.id}`)).body.events;
  expect(event.changes).toEqual({ hard_due: { from: null, to: "2027-01-08" } });
});

it("候補を断ると消え、日付は付かない。操作にも数えない", async () => {
  const jt = jottoss(START);
  const task = (await jt.add("明日 歯医者に電話")).body.task;
  jt.advanceDays(1);

  const dismissed = await jt.call("POST", `/api/tasks/${task.id}/date-suggestion/dismiss`);

  expect(dismissed.body.task).toMatchObject({ soft_target: null, date_suggestion: null, last_touched_at: task.last_touched_at });
  expect((await jt.call("GET", `/api/events?task=${task.id}`)).body.events).toHaveLength(1);
  expect((await jt.call("POST", `/api/tasks/${task.id}/date-suggestion/dismiss`)).status).toBe(404);
  expect((await jt.call("POST", "/api/tasks/01JGABCDEFGHJKMNPQRSTVWXYZ/date-suggestion/accept")).status).toBe(404);
});

it("日付や繰り返しを付けて入れたタスクには、候補を出さない。後から日付を付けても消える", async () => {
  const jt = jottoss(START);
  expect((await jt.add("金曜に資料を送る", { soft_target: "2027-01-04" })).body.task.date_suggestion).toBeNull();
  expect((await jt.add("金曜に資料を送る", { recurrence: { unit: "week" } })).body.task.date_suggestion).toBeNull();

  const task = (await jt.add("金曜に資料を送る")).body.task;
  expect((await jt.patch(task.id, { hard_due: "2027-01-10" })).body.task.date_suggestion).toBeNull();
});

it("タイトルを直すと、直した日を基準に候補を読み直す", async () => {
  const jt = jottoss(START);
  const task = (await jt.add("資料を送る")).body.task;
  jt.advanceDays(1); // 東京 12-31（木）

  const retitled = (await jt.patch(task.id, { title: "明日 資料を送る" })).body.task;
  expect(retitled.date_suggestion).toEqual({ field: "soft_target", date: "2027-01-01", phrase: "明日" });
  // タイトルのほかを直しても、候補は変わらない。
  jt.advanceDays(5);
  expect((await jt.patch(task.id, { memo: "PDF で" })).body.task.date_suggestion.date).toBe("2027-01-01");
  expect((await jt.patch(task.id, { title: "資料を送る" })).body.task.date_suggestion).toBeNull();
});

it("メモから作ったタスクにも、タイトルから候補が付く", async () => {
  const jt = jottoss(START);
  await jt.call("POST", "/api/memos", { id: "11111111-1111-4111-8111-111111111111", body: "12/31 年賀状〆" });
  const made = await jt.call("POST", "/api/memos/11111111-1111-4111-8111-111111111111/task", {});
  expect(made.body.task.date_suggestion).toEqual({ field: "hard_due", date: "2026-12-31", phrase: "12/31" });
});

it("期限・目安・出す日の値にも、同じ日付の語が使える", async () => {
  const jt = jottoss(START);
  const task = (await jt.add("書類を出す", { hard_due: "来週金曜", soft_target: "明日" })).body.task;
  expect(task).toMatchObject({ hard_due: "2027-01-08", soft_target: "2026-12-31" });
  expect((await jt.patch(task.id, { show_from: "金曜" })).body.task.show_from).toBe("2027-01-01");
  expect((await jt.patch(task.id, { hard_due: "月末" })).body.task.hard_due).toBe("2026-12-31");

  const refused = await jt.patch(task.id, { hard_due: "そのうち" });
  expect(refused.status).toBe(400);
  expect(refused.body.error).toContain("hard_due");
  expect((await jt.patch(task.id, { hard_due: "2026-02-30" })).status).toBe(400);
});
