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
