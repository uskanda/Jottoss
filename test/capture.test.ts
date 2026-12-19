import { expect, it } from "vitest";
import { jottoss, titles } from "./helpers";

it("タイトルだけで投入すると active の一覧に出る", async () => {
  const jt = jottoss("2026-12-15T01:00:00Z");

  const created = await jt.add("税金の書類を出す");

  expect(created.status).toBe(201);
  expect(created.body.task).toMatchObject({ title: "税金の書類を出す", status: "active", hard_due: null });
  expect(titles(await jt.list())).toEqual(["税金の書類を出す"]);
});

it("同じ id で2回投入しても、タスクは1件だけできる", async () => {
  const jt = jottoss("2026-12-15T01:00:00Z");
  const id = "01KCG5Z3X0ABCDEFGHJKMNPQRS"; // 端末が決めた id。応答を受け取れずに送り直すときに同じものを使う

  const first = await jt.add("オフラインで思いついたこと", { id });
  jt.setNow("2026-12-15T01:05:00Z");
  const again = await jt.add("オフラインで思いついたこと", { id });

  expect(first.status).toBe(201);
  expect(first.body.task.id).toBe(id);
  expect(again.status).toBe(200);
  expect(again.body.task).toEqual(first.body.task);
  expect(titles(await jt.list())).toEqual(["オフラインで思いついたこと"]);
  expect((await jt.add("形のおかしい id", { id: "abc" })).status).toBe(400);
});
