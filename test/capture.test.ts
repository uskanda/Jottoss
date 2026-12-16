import { expect, it } from "vitest";
import { jottoss, titles } from "./helpers";

it("タイトルだけで投入すると active の一覧に出る", async () => {
  const jt = jottoss("2026-12-15T01:00:00Z");

  const created = await jt.add("税金の書類を出す");

  expect(created.status).toBe(201);
  expect(created.body.task).toMatchObject({ title: "税金の書類を出す", status: "active", hard_due: null });
  expect(titles(await jt.list())).toEqual(["税金の書類を出す"]);
});
