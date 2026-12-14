import { expect, it } from "vitest";
import { jottoss, runCron, titles } from "./helpers";

it("一覧APIは寝かせの件数を返す", async () => {
  const jt = jottoss("2026-12-01T01:00:00Z");
  await jt.add("放っておいたタスク1");
  await jt.add("放っておいたタスク2");
  jt.setNow("2026-12-07T01:00:00Z");
  await jt.add("最近のタスク");
  await runCron("2026-12-07T18:00:00Z");

  const list = await jt.list();

  expect(titles(list)).toEqual(["最近のタスク"]);
  expect(list.body.dormant_count).toBe(2);
});
