import { expect, it } from "vitest";
import { jottoss, runCron, titles } from "./helpers";

it("7日間操作のないタスクは寝かせに移る", async () => {
  const jt = jottoss("2026-12-01T01:00:00Z"); // 東京 12-01 10:00
  await jt.add("古いタスク");

  await runCron("2026-12-06T18:00:00Z"); // 東京 12-07 03:00。6日目
  expect(titles(await jt.list())).toEqual(["古いタスク"]);

  await runCron("2026-12-07T18:00:00Z"); // 東京 12-08 03:00。7日目
  await runCron("2026-12-07T19:00:00Z"); // 同じ日の2回目
  expect(titles(await jt.list())).toEqual([]);
  expect(titles(await jt.list("?status=dormant"))).toEqual(["古いタスク"]);
});

it("寝かせの日数は Asia/Tokyo の日付で数える", async () => {
  const jt = jottoss("2026-12-01T14:00:00Z"); // 東京 12-01 23:00。UTC も 12-01
  await jt.add("夜に入れたタスク");
  jt.setNow("2026-12-01T15:30:00Z"); // 東京 12-02 00:30。UTC はまだ 12-01
  await jt.add("日付が変わってから入れたタスク");

  // 東京 12-08 00:30。前者は東京の日付で7日目だが、経過時間では6日と1時間半である。
  await runCron("2026-12-07T15:30:00Z");
  expect(titles(await jt.list())).toEqual(["日付が変わってから入れたタスク"]);

  // 東京 12-08 23:00。後者は UTC の日付なら7日目だが、東京の日付では6日目である。
  await runCron("2026-12-08T14:00:00Z");
  expect(titles(await jt.list())).toEqual(["日付が変わってから入れたタスク"]);

  await runCron("2026-12-08T15:00:00Z"); // 東京 12-09 00:00
  expect(titles(await jt.list())).toEqual([]);
});

it("ハード期限のあるタスクは寝かせに移らない", async () => {
  const jt = jottoss("2026-12-01T01:00:00Z");
  await jt.add("確定申告を出す", { hard_due: "2027-03-15" });
  await jt.add("期限の無いタスク");

  await runCron("2026-12-31T18:00:00Z"); // 30日後

  expect(titles(await jt.list())).toEqual(["確定申告を出す"]);
  expect(titles(await jt.list("?status=dormant"))).toEqual(["期限の無いタスク"]);
});
