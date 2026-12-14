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
