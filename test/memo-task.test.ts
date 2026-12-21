import { expect, it } from "vitest";
import { deviceMemo, ids, memoApp } from "./memo-helpers";

it("メモから「ToDoにする」と、最初の行がタイトル、本文がメモ欄の、元のメモを指すタスクができる", async () => {
  const jt = memoApp("2026-12-21T01:00:00Z");
  await jt.sync(0, [deviceMemo("m1", { body: "自転車のチェーンを清掃する\nオイルは前回と同じもの" })]);

  const made = await jt.toTask("m1");
  expect(made.status).toBe(201);
  expect(made.body).toMatchObject({
    created: true,
    task: {
      title: "自転車のチェーンを清掃する",
      memo: "自転車のチェーンを清掃する\nオイルは前回と同じもの",
      status: "active",
      source_memo_id: "m1",
    },
  });

  // メモは Inbox に残る。
  expect(ids(await jt.inbox())).toEqual(["m1"]);
  // 今やるの一覧にも出る。
  expect((await jt.list()).body.tasks.map((t: { title: string }) => t.title)).toEqual(["自転車のチェーンを清掃する"]);
});

it("同じメモから2回「ToDoにする」と、最初に作ったタスクを返す", async () => {
  const jt = memoApp("2026-12-21T01:00:00Z");
  await jt.record("w1", "ゴミ袋を買い足す");
  const first = await jt.toTask("w1");
  const second = await jt.toTask("w1", { title: "別のタイトル" });
  expect(second.status).toBe(200);
  expect(second.body).toMatchObject({ created: false, task: { id: first.body.task.id, title: "ゴミ袋を買い足す", memo: null } });
  expect((await jt.list()).body.tasks).toHaveLength(1);
});

it("メモの一覧と1件の応答は、ToDo にしたメモから作ったタスクの id を持つ", async () => {
  const jt = memoApp("2026-12-21T01:00:00Z");
  await jt.record("w1", "ゴミ袋を買い足す");
  await jt.record("w2", "読みたい本のメモ");
  const made = await jt.toTask("w1");

  expect((await jt.inbox()).body.taskIds).toEqual({ w1: made.body.task.id });
  expect((await jt.call("GET", "/api/memos/w1")).body).toMatchObject({ memo: { id: "w1" }, taskId: made.body.task.id });
  expect((await jt.call("GET", "/api/memos/w2")).body).toMatchObject({ memo: { id: "w2" }, taskId: null });
});

it("タイトルを渡せばそれを使い、本文の無いメモはタイトルが要る", async () => {
  const jt = memoApp("2026-12-21T01:00:00Z");
  await jt.record("w1", "https://example.com/article");
  expect((await jt.toTask("w1", { title: "記事を読む" })).body.task).toMatchObject({
    title: "記事を読む",
    memo: "https://example.com/article",
  });

  await jt.upload("a1", "w2", "png-bytes");
  await jt.record("w2", "");
  expect((await jt.toTask("w2")).status).toBe(400);
  expect((await jt.toTask("w2", { title: "写真の部品を注文する" })).status).toBe(201);

  expect((await jt.toTask("nothing")).status).toBe(404);
});

it("1つの語で、メモの本文とタスクのタイトルを、状態に関係なく探す", async () => {
  const jt = memoApp("2026-12-21T01:00:00Z");
  await jt.sync(0, [
    deviceMemo("m1", { body: "チェーンオイルの銘柄" }),
    deviceMemo("m2", { body: "チェーン交換の手順の動画", archivedAt: 3000 }),
    deviceMemo("m3", { body: "関係ないメモ" }),
  ]);
  const done = await jt.add("チェーンを買う");
  await jt.patch(done.body.task.id, { status: "done" });
  await jt.add("自転車のチェーンを清掃する");
  await jt.add("年賀状の宛名を確認する");

  const found = await jt.search("チェーン");
  expect(found.status).toBe(200);
  expect(found.body.memos.map((m: { id: string }) => m.id).sort()).toEqual(["m1", "m2"]);
  expect(found.body.tasks.map((t: { title: string }) => t.title).sort()).toEqual(["チェーンを買う", "自転車のチェーンを清掃する"]);

  expect((await jt.search(" ")).status).toBe(400);
});

it("メモの一覧は本文で絞り込め、件数の上限を指定できる", async () => {
  const jt = memoApp("2026-12-21T01:00:00Z");
  await jt.sync(0, [
    deviceMemo("m1", { body: "牛乳", createdAt: 1000 }),
    deviceMemo("m2", { body: "卵と牛乳", createdAt: 2000 }),
    deviceMemo("m3", { body: "パン", createdAt: 3000 }),
  ]);
  expect(ids(await jt.call("GET", "/api/memos?q=牛乳"))).toEqual(["m2", "m1"]);
  expect(ids(await jt.call("GET", "/api/memos?limit=2"))).toEqual(["m3", "m2"]);
  expect((await jt.call("GET", "/api/memos?limit=0")).status).toBe(400);
  expect((await jt.call("GET", "/api/memos?view=trash")).status).toBe(400);
});

it("Claude が入れたメモは、入れたものとして Claude を記録し、端末へも同期される", async () => {
  const jt = memoApp("2026-12-21T01:00:00Z");
  const created = await jt.record("c1", "Claude から", { sourceApp: "Claude" });
  expect(created.body.memo).toMatchObject({ entryPoint: "WEB", sourceApp: "Claude", evaluated: false });
  expect((await jt.sync(0)).body.changes[0]).toMatchObject({ id: "c1", sourceApp: "Claude" });
  expect((await jt.record("c2", "長すぎる", { sourceApp: "x".repeat(101) })).status).toBe(400);
});
