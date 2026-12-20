import { expect, it } from "vitest";
import { jottoss, titles } from "./helpers";

// 週次レビューを待たずに、本人がいつでも「捨てる」を選べる。データは消さずに残す。

it("今やるのタスクを捨てると、今やるから消え、探すと捨てたとして見つかる", async () => {
  const jt = jottoss("2026-12-15T01:00:00Z");
  const id = (await jt.add("間違えて入れたこと")).body.task.id;

  const dropped = await jt.patch(id, { status: "dropped" });

  expect(dropped.status).toBe(200);
  expect(titles(await jt.list())).toEqual([]);
  const found = await jt.list(`?q=${encodeURIComponent("間違えて")}`);
  expect(found.body.tasks).toMatchObject([{ title: "間違えて入れたこと", status: "dropped" }]);
});

it("レビューの外で捨てたものも、今週捨てた件数に数える", async () => {
  const jt = jottoss("2026-12-15T01:00:00Z");
  const id = (await jt.add("やらないと決めたこと")).body.task.id;

  await jt.patch(id, { status: "dropped" });

  expect((await jt.review()).body.dropped_this_week).toBe(1);
});

it("捨てたタスクは今やるに戻せる", async () => {
  const jt = jottoss("2026-12-15T01:00:00Z");
  const id = (await jt.add("やっぱりやること")).body.task.id;
  await jt.patch(id, { status: "dropped" });

  const restored = await jt.patch(id, { status: "active" });

  expect(restored.body.task.status).toBe("active");
  expect(titles(await jt.list())).toEqual(["やっぱりやること"]);
});
