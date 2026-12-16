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

it("検索は状態に関係なくタイトルの部分一致でタスクを返す", async () => {
  const jt = jottoss("2026-12-01T01:00:00Z");
  await jt.add("住民税を払う");
  await runCron("2026-12-07T18:00:00Z"); // 寝かせになる
  jt.setNow("2026-12-10T01:00:00Z");
  await jt.add("税金の書類を出す");
  const done = (await jt.add("税理士に連絡する")).body.task.id;
  await jt.patch(done, { status: "done" });
  const dropped = (await jt.add("消費税の本を読む")).body.task.id;
  await jt.patch(dropped, { status: "dropped" });
  await jt.add("牛乳を買う");

  const found = await jt.list(`?q=${encodeURIComponent("税")}`);

  expect(found.status).toBe(200);
  const byTitle = Object.fromEntries((found.body.tasks as { title: string; status: string }[]).map((t) => [t.title, t.status]));
  expect(byTitle).toEqual({
    住民税を払う: "dormant",
    税金の書類を出す: "active",
    税理士に連絡する: "done",
    消費税の本を読む: "dropped",
  });
});
