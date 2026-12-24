import { expect, it } from "vitest";
import { delivery, deviceMemo, ids, memoApp } from "./memo-helpers";

// 端末がサーバーへ直接書くときの操作。docs/android.md の「データの置き場所」。

it("端末は入口と記録した時刻を付けて記録でき、先の時刻は今に丸める", async () => {
  const jt = memoApp("2026-12-25T01:00:00Z");
  const earlier = jt.nowMs() - 60_000;
  const shared = await jt.record("d1", "共有した", { entryPoint: "SHARE", sourceApp: "com.android.chrome", createdAt: earlier });
  expect(shared.status).toBe(201);
  expect(shared.body.memo).toMatchObject({ entryPoint: "SHARE", sourceApp: "com.android.chrome", createdAt: earlier, updatedAt: jt.nowMs() });

  const future = await jt.record("d2", "時計がずれた端末", { entryPoint: "WIDGET", createdAt: jt.nowMs() + 3_600_000 });
  expect(future.body.memo.createdAt).toBe(jt.nowMs());

  expect((await jt.record("d3", "x", { entryPoint: "PHONE" })).status).toBe(400);
  expect((await jt.record("d4", "x", { createdAt: -1 })).status).toBe(400);
});

it("メモをアーカイブし、取り消せる。送信を始めたメモもアーカイブできる", async () => {
  const jt = memoApp("2026-12-25T01:00:00Z");
  await jt.record("w1", "読んだ記事");
  const archived = await jt.call("PATCH", "/api/memos/w1", { archived: true });
  expect(archived.status).toBe(200);
  expect(archived.body.memo.archivedAt).toBe(jt.nowMs());
  expect(ids(await jt.inbox())).toEqual([]);

  // 2回目は最初の時刻のまま。
  jt.advanceSeconds(10);
  expect((await jt.call("PATCH", "/api/memos/w1", { archived: true })).body.memo.archivedAt).toBe(jt.nowMs() - 10_000);

  expect((await jt.call("PATCH", "/api/memos/w1", { archived: false })).body.memo.archivedAt).toBeNull();
  expect(ids(await jt.inbox())).toEqual(["w1"]);

  await jt.sync(0, [deviceMemo("sent", { deliveries: [delivery("d", "SENT")] })]);
  expect((await jt.call("PATCH", "/api/memos/sent", { archived: true })).status).toBe(200);
  expect((await jt.call("PATCH", "/api/memos/w1", { archived: "yes" })).status).toBe(400);
});

it("「ToDoにする」で端末が決めた id のタスクを作り、メモをアーカイブできる。送り直しでも1件のまま", async () => {
  const jt = memoApp("2026-12-25T01:00:00Z");
  await jt.record("w1", "電球を替える");
  const id = "01KQ0000000000000000000000";
  const made = await jt.toTask("w1", { id, archive: true });
  expect(made.status).toBe(201);
  expect(made.body.task).toMatchObject({ id, title: "電球を替える", source_memo_id: "w1" });
  expect(ids(await jt.inbox())).toEqual([]);

  const again = await jt.toTask("w1", { id, archive: true });
  expect(again.body).toMatchObject({ created: false, task: { id } });
  expect((await jt.list()).body.tasks).toHaveLength(1);

  await jt.record("w2", "x");
  expect((await jt.toTask("w2", { id: "not-a-ulid" })).status).toBe(400);
});

it("「ToDoにする」でアーカイブしたメモは、「メモに戻す」で一覧に戻る", async () => {
  const jt = memoApp("2026-12-25T01:00:00Z");
  await jt.record("w1", "電球を替える");
  const made = await jt.toTask("w1", { archive: true });
  expect(ids(await jt.inbox())).toEqual([]);
  const back = await jt.call("POST", `/api/tasks/${made.body.task.id}/memo`, {});
  expect(back.status).toBe(200);
  expect(back.body.memo).toMatchObject({ id: "w1", archivedAt: null });
  expect(ids(await jt.inbox())).toEqual(["w1"]);
});
