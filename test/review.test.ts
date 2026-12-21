import { expect, it } from "vitest";
import { jottoss, runCron, titles } from "./helpers";

type App = ReturnType<typeof jottoss>;

async function reviewTitles(jt: App) {
  const reply = await jt.review();
  expect(reply.status).toBe(200);
  return titles(reply);
}

it("レビューで提示したタスクは28日間候補に出ない", async () => {
  const jt = jottoss("2026-11-25T01:00:00Z");
  await jt.add("A");
  await runCron("2026-12-01T18:00:00Z"); // A が寝かせになる
  jt.setNow("2026-12-03T01:00:00Z");
  await jt.add("B");

  jt.setNow("2026-12-07T01:00:00Z"); // 月曜 (2026-W50)
  expect(await reviewTitles(jt)).toEqual(["A"]);

  await runCron("2026-12-09T18:00:00Z"); // B が寝かせになる
  jt.setNow("2026-12-14T01:00:00Z"); // 翌週の月曜 (2026-W51)
  expect(await reviewTitles(jt)).toEqual(["B"]);

  jt.setNow("2027-01-03T01:00:00Z"); // A を提示してから27日後 (2026-W53)
  expect(await reviewTitles(jt)).toEqual([]);

  jt.setNow("2027-01-04T01:00:00Z"); // 28日後 (2027-W01)
  expect(await reviewTitles(jt)).toEqual(["A"]);
});

it("レビューの対象は同じ週の中で変わらない", async () => {
  const jt = jottoss("2026-12-01T01:00:00Z");
  for (const title of ["1", "2", "3", "4", "5", "6", "7", "8"]) await jt.add(title);
  await runCron("2026-12-07T18:00:00Z"); // 8件とも寝かせになる

  jt.setNow("2026-12-14T01:00:00Z"); // 月曜
  jt.setRandom(() => 0);
  const first = await reviewTitles(jt);

  jt.setNow("2026-12-20T14:00:00Z"); // 同じ週の日曜 23:00
  jt.setRandom(() => 0.99);
  const again = await reviewTitles(jt);

  expect(first.length).toBeGreaterThanOrEqual(3);
  expect(first.length).toBeLessThanOrEqual(5);
  expect(again).toEqual(first);
});

it("レビューで続けたタスクは active に戻り7日間は寝かせに戻らない", async () => {
  const jt = jottoss("2026-11-25T01:00:00Z");
  const id = (await jt.add("続けるタスク")).body.task.id;
  await runCron("2026-12-01T18:00:00Z"); // 寝かせになる
  jt.setNow("2026-12-07T01:00:00Z");
  expect(await reviewTitles(jt)).toEqual(["続けるタスク"]);

  const kept = await jt.sort(id, "keep");

  expect(kept.status).toBe(200);
  expect(kept.body.task.status).toBe("active");
  await runCron("2026-12-12T18:00:00Z"); // 続けてから東京の日付で6日目
  expect(titles(await jt.list())).toEqual(["続けるタスク"]);
});

it("捨てた件数を今週の成果として返す", async () => {
  const jt = jottoss("2026-11-25T01:00:00Z");
  const ids: string[] = [];
  for (const title of ["捨てる1", "捨てる2", "残す"]) ids.push((await jt.add(title)).body.task.id);
  const direct = (await jt.add("一覧から捨てる")).body.task.id;
  await runCron("2026-12-01T18:00:00Z");

  jt.setNow("2026-12-07T01:00:00Z"); // 月曜 (2026-W50)
  await jt.review();
  expect((await jt.sort(ids[0]!, "drop")).body.dropped_this_week).toBe(1);
  expect((await jt.sort(ids[1]!, "drop")).body.dropped_this_week).toBe(2);
  await jt.patch(direct, { status: "dropped" });
  expect((await jt.review()).body.dropped_this_week).toBe(3);

  jt.setNow("2026-12-14T01:00:00Z"); // 翌週
  expect((await jt.review()).body.dropped_this_week).toBe(0);
});

it("仕分けたタスクはその週のレビューで仕分け済みになる", async () => {
  const jt = jottoss("2026-11-25T01:00:00Z");
  const later = (await jt.add("いつかのまま")).body.task.id;
  await jt.patch(later, { status: "someday" });
  await jt.add("まだ選ばない");
  await runCron("2026-12-01T18:00:00Z");

  jt.setNow("2026-12-07T01:00:00Z");
  await jt.review();
  const again = await jt.sort(later, "someday"); // いつかのタスクに「いつか」をもう一度選ぶ

  expect(again.status).toBe(200);
  expect(again.body.task.status).toBe("someday");
  const reviewed = Object.fromEntries(
    ((await jt.review()).body.tasks as { title: string; reviewed: boolean }[]).map((t) => [t.title, t.reviewed]),
  );
  expect(reviewed).toEqual({ いつかのまま: true, まだ選ばない: false });
});

it("見直すものがあるかを尋ねても、今週の対象は選ばれない", async () => {
  const jt = jottoss("2026-11-25T01:00:00Z");
  const pending = async () => (await jt.call("GET", "/api/review/pending")).body;
  await jt.add("A");
  expect(await pending()).toEqual({ pending: false });
  await runCron("2026-12-01T18:00:00Z"); // A が寝かせになる
  jt.setNow("2026-12-03T01:00:00Z");
  await jt.add("B");

  jt.setNow("2026-12-07T01:00:00Z"); // 月曜。端末の「今やる」が尋ねる
  expect(await pending()).toEqual({ pending: true });

  await runCron("2026-12-10T18:00:00Z"); // 同じ週に B も寝かせになる
  jt.setNow("2026-12-11T01:00:00Z"); // 本人がレビューを開く
  expect(await reviewTitles(jt)).toEqual(["A", "B"]);
});

it("今週の対象をすべて仕分けたら、見直すものは無い", async () => {
  const jt = jottoss("2026-11-25T01:00:00Z");
  const id = (await jt.add("A")).body.task.id;
  await runCron("2026-12-01T18:00:00Z");
  jt.setNow("2026-12-07T01:00:00Z");
  await jt.review();
  expect((await jt.call("GET", "/api/review/pending")).body).toEqual({ pending: true });

  await jt.sort(id, "drop");

  expect((await jt.call("GET", "/api/review/pending")).body).toEqual({ pending: false });
});
