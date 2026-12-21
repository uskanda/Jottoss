import { expect, it } from "vitest";
import { delivery, deviceMemo, ids, memoApp as quik } from "./memo-helpers";

// Web からのメモの操作。Quik の server/test/web.test.ts から引き継いだ。

it("Web で記録したメモは、入り口が Web の、端末の同期を待つメモになる", async () => {
  const q = quik("2026-12-17T01:00:00Z");
  const created = await q.record("w1", "牛乳を買う");
  expect(created.status).toBe(201);
  expect(created.body.memo).toMatchObject({ body: "牛乳を買う", entryPoint: "WEB", evaluated: false, createdAt: q.nowMs() });

  q.advanceSeconds(1);
  await q.record("w2", "次のメモ");
  expect(ids(await q.inbox())).toEqual(["w2", "w1"]);

  expect((await q.record("w1", "送り直し")).body.memo.body).toBe("牛乳を買う"); // 同じ id の送り直しは同じ1件
});

it("画像を添えて記録すると、その画像を添付に持つメモが1件できる", async () => {
  const q = quik("2026-12-17T01:00:00Z");
  expect(await q.upload("a1", "w1", "png-bytes", "image/png", "写真.png")).toBe(200);
  const created = await q.record("w1", "");
  expect(created.status).toBe(201);
  expect(created.body.memo.attachments).toEqual([{ id: "a1", mimeType: "image/png", fileName: "写真.png", sizeBytes: 9, stored: true }]);
  expect((await q.sync(0)).body.changes[0].attachments).toHaveLength(1);
});

it("本文も添付もない記録は保存しない", async () => {
  const q = quik("2026-12-17T01:00:00Z");
  expect((await q.record("w1", "  \n")).status).toBe(400);
  expect((await q.call("POST", "/api/memos", { body: "id がない" })).status).toBe(400);
  expect(ids(await q.inbox())).toEqual([]);
});

it("未処理のメモは Web で本文を直せる", async () => {
  const q = quik("2026-12-17T01:00:00Z");
  await q.sync(0, [deviceMemo("m1")]);
  q.advanceSeconds(5);
  const edited = await q.edit("m1", "直した");
  expect(edited.body.memo).toMatchObject({ body: "直した", updatedAt: q.nowMs() });
  expect((await q.sync(0)).body.changes[0].body).toBe("直した");

  expect((await q.edit("m1", " ")).status).toBe(400);
  expect((await q.edit("nothing", "x")).status).toBe(404);
});

it("確認待ちと失敗のメモは直せるが、送信待ちと送信済みのメモは直せず消せない", async () => {
  const q = quik("2026-12-17T01:00:00Z");
  await q.upload("a1", "pending", "x");
  await q.sync(0, [
    deviceMemo("awaiting", { deliveries: [delivery("d1", "AWAITING_CONFIRMATION")] }),
    deviceMemo("failed", { deliveries: [delivery("d2", "FAILED", { lastError: "HTTP 503" })] }),
    deviceMemo("pending", {
      deliveries: [delivery("d3", "PENDING")],
      attachments: [{ id: "a1", mimeType: "image/png", fileName: "a.png", sizeBytes: 1 }],
    }),
    deviceMemo("sent", { archivedAt: 3000, deliveries: [delivery("d4", "SENT", { sentAt: 3000 })] }),
  ]);

  expect((await q.edit("awaiting", "直す")).status).toBe(200);
  expect((await q.edit("failed", "直す")).status).toBe(200);
  for (const id of ["pending", "sent"]) {
    expect((await q.edit(id, "直す")).status).toBe(409);
    expect((await q.remove(id)).status).toBe(409);
  }
  expect((await q.removeAttachment("pending", "a1")).status).toBe(409);
  expect((await q.call("GET", "/api/memos/pending")).body.memo.body).toBe("body pending");
});

it("Web で添付を外せる。最後の1つは、本文がなければ外せない", async () => {
  const q = quik("2026-12-17T01:00:00Z");
  await q.upload("a1", "w1", "one");
  await q.upload("a2", "w1", "two");
  await q.record("w1", "");

  expect((await q.removeAttachment("w1", "a1")).body.memo.attachments).toHaveLength(1);
  expect((await q.download("a1")).status).toBe(404);
  expect((await q.removeAttachment("w1", "a2")).status).toBe(400);
  expect((await q.removeAttachment("w1", "nothing")).status).toBe(404);
});

it("Web で削除したメモは一覧から消え、添付も取得できず、端末へ削除が伝わる", async () => {
  const q = quik("2026-12-17T01:00:00Z");
  await q.upload("a1", "w1", "one");
  await q.record("w1", "消す");
  const before = (await q.sync(0)).body.cursor;

  expect((await q.remove("w1")).status).toBe(200);
  expect(ids(await q.inbox())).toEqual([]);
  expect((await q.download("a1")).status).toBe(404);
  expect((await q.call("GET", "/api/memos/w1")).status).toBe(404);
  expect((await q.remove("w1")).status).toBe(404);

  const reply = await q.sync(before);
  expect(reply.body.changes).toHaveLength(1);
  expect(reply.body.changes[0]).toMatchObject({ id: "w1", deletedAt: q.nowMs() });
});
