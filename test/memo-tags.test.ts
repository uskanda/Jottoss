import { expect, it } from "vitest";
import { delivery, deviceMemo, ids, memoApp } from "./memo-helpers";

// メモのタグ。決まりは plans/phase3-memos/memo-tags.md にある。

const tagMemo = (jt: ReturnType<typeof memoApp>, id: string, change: Record<string, unknown>) =>
  jt.call("POST", `/api/memos/${id}/tags`, change);

it("記録するときにタグを付けられ、タスクと同じタグの一覧に数が入る", async () => {
  const jt = memoApp("2026-12-22T01:00:00Z");
  const created = await jt.record("w1", "https://example.com/a", { tags: ["FromX", " 読む ", "読む"] });
  expect(created.status).toBe(201);
  expect(created.body.memo.tags).toEqual(["FromX", "読む"]);

  await jt.add("記事をまとめる", { tags: ["読む"] });
  expect((await jt.call("GET", "/api/tags")).body.tags).toEqual([
    { name: "FromX", count: 1 },
    { name: "読む", count: 2 },
  ]);
  expect((await jt.inbox()).body.memos[0].tags).toEqual(["FromX", "読む"]);
});

it("足すだけ・外すだけの操作は、ほかのタグを残す", async () => {
  const jt = memoApp("2026-12-22T01:00:00Z");
  await jt.record("w1", "ポスト", { tags: ["本人のタグ"] });

  const added = await tagMemo(jt, "w1", { add: ["処理済み"] });
  expect(added.status).toBe(200);
  expect(added.body.memo.tags).toEqual(["処理済み", "本人のタグ"]);
  // 付いているタグを足しても、付いていないタグを外しても誤りにしない。
  expect((await tagMemo(jt, "w1", { add: ["処理済み"], remove: ["無いタグ"] })).body.memo.tags).toEqual(["処理済み", "本人のタグ"]);

  expect((await tagMemo(jt, "w1", { remove: ["本人のタグ"] })).body.memo.tags).toEqual(["処理済み"]);
  // どこからも使われなくなったタグは一覧から消える。
  expect((await jt.call("GET", "/api/tags")).body.tags).toEqual([{ name: "処理済み", count: 1 }]);
});

it("PATCH の tags は付け直しで、本文だけ・タグだけでも直せる", async () => {
  const jt = memoApp("2026-12-22T01:00:00Z");
  await jt.record("w1", "本文", { tags: ["a", "b"] });

  const retagged = await jt.call("PATCH", "/api/memos/w1", { tags: ["c"] });
  expect(retagged.body.memo).toMatchObject({ body: "本文", tags: ["c"] });
  const edited = await jt.edit("w1", "直した");
  expect(edited.body.memo).toMatchObject({ body: "直した", tags: ["c"] });
  expect((await jt.call("PATCH", "/api/memos/w1", {})).status).toBe(400);
  expect((await jt.call("PATCH", "/api/memos/w1", { tags: "c" })).status).toBe(400);
});

it("送信を始めたメモも、アーカイブしたメモも、タグは付け外しできる", async () => {
  const jt = memoApp("2026-12-22T01:00:00Z");
  await jt.sync(0, [deviceMemo("sent", { archivedAt: 3000, deliveries: [delivery("d1", "SENT", { sentAt: 3000 })] })]);

  expect((await tagMemo(jt, "sent", { add: ["処理済み"] })).body.memo.tags).toEqual(["処理済み"]);
  expect((await jt.call("PATCH", "/api/memos/sent", { tags: ["FromX"] })).body.memo.tags).toEqual(["FromX"]);
  expect((await jt.call("PATCH", "/api/memos/sent", { body: "直す", tags: [] })).status).toBe(409);
  expect((await jt.call("GET", "/api/memos/sent")).body.memo.tags).toEqual(["FromX"]);
});

it("タグの変更は端末に届くが、本文の更新日時は変えず、端末の同期でタグは消えない", async () => {
  const jt = memoApp("2026-12-22T01:00:00Z");
  await jt.sync(0, [deviceMemo("m1")]);
  const cursor = (await jt.sync(0)).body.cursor;

  jt.advanceSeconds(10);
  await tagMemo(jt, "m1", { add: ["処理済み"] });
  const changes = (await jt.sync(cursor)).body.changes;
  expect(changes).toHaveLength(1);
  expect(changes[0]).toMatchObject({ id: "m1", updatedAt: 1000, tags: ["処理済み"] });

  // 端末はタグを知らずに同じメモを送り直す。
  await jt.sync(0, [deviceMemo("m1", { body: "端末で直した", updatedAt: 2000 })]);
  expect((await jt.call("GET", "/api/memos/m1")).body.memo).toMatchObject({ body: "端末で直した", tags: ["処理済み"] });
});

it("タグが付いたもの・付いていないもので絞り込める", async () => {
  const jt = memoApp("2026-12-22T01:00:00Z");
  await jt.record("w1", "https://x.com/a/status/1");
  jt.advanceSeconds(1);
  await jt.record("w2", "https://x.com/b/status/2", { tags: ["処理済み"] });
  jt.advanceSeconds(1);
  await jt.record("w3", "ほかのメモ");

  expect(ids(await jt.call("GET", "/api/memos?view=all&q=x.com&excludeTag=処理済み"))).toEqual(["w1"]);
  expect(ids(await jt.call("GET", `/api/memos?tag=${encodeURIComponent("処理済み")}`))).toEqual(["w2"]);
});

it("消したメモにはタグを付けられず、消すとタグも外れる", async () => {
  const jt = memoApp("2026-12-22T01:00:00Z");
  await jt.record("w1", "消すメモ", { tags: ["一時"] });
  await jt.remove("w1");
  expect((await jt.call("GET", "/api/tags")).body.tags).toEqual([]);
  expect((await tagMemo(jt, "w1", { add: ["x"] })).status).toBe(404);
  expect((await tagMemo(jt, "nothing", { add: ["x"] })).status).toBe(404);
});

it("タグの名前が正しくなければ断る", async () => {
  const jt = memoApp("2026-12-22T01:00:00Z");
  await jt.record("w1", "本文");
  expect((await tagMemo(jt, "w1", {})).status).toBe(400);
  expect((await tagMemo(jt, "w1", { add: [""] })).status).toBe(400);
  expect((await tagMemo(jt, "w1", { add: ["x".repeat(51)] })).status).toBe(400);
  expect((await jt.record("w2", "本文", { tags: "a" })).status).toBe(400);
});
