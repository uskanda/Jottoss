import { expect, it } from "vitest";
import { runCron } from "./helpers";
import { changeIds, delivery, deviceMemo, ids, memoApp as quik } from "./memo-helpers";

// 端末（Quik のアプリ）の同期。Quik の server/test/sync.test.ts から引き継いだ。

it("端末が送ったメモは Web アプリの一覧に出て、送信の状態も伝わる", async () => {
  const q = quik("2026-12-17T01:00:00Z");
  const first = await q.sync(0, [deviceMemo("m1"), deviceMemo("m2", { createdAt: 2000 })]);
  expect(first.status).toBe(200);
  expect(ids(await q.inbox())).toEqual(["m2", "m1"]);

  await q.sync(first.body.cursor, [
    deviceMemo("m1", { archivedAt: 5000, updatedAt: 5000, deliveries: [delivery("d1", "SENT", { sentAt: 5000 })] }),
  ]);
  expect(ids(await q.inbox())).toEqual(["m2"]);
  const archived = (await q.archive()).body.memos[0];
  expect(archived.deliveries).toEqual([{ ...delivery("d1", "SENT", { sentAt: 5000 }), origin: "DEVICE" }]);
});

it("番号より後に変わったメモだけを返す", async () => {
  const q = quik("2026-12-17T01:00:00Z");
  const first = await q.sync(0, [deviceMemo("m1")]);
  expect(changeIds(first)).toEqual(["m1"]); // 送ったメモも戻る。端末は更新日時が同じなので何もしない。

  expect(changeIds(await q.sync(first.body.cursor))).toEqual([]);

  await q.record("w1", "Webから");
  const next = await q.sync(first.body.cursor);
  expect(changeIds(next)).toEqual(["w1"]);
  expect(next.body.changes[0]).toMatchObject({ entryPoint: "WEB", evaluated: false, body: "Webから" });
  expect(next.body.cursor).toBeGreaterThan(first.body.cursor);
});

it("両側で変えたメモは、更新日時の新しい方の本文が残る", async () => {
  const q = quik("2026-12-17T01:00:00Z");
  await q.sync(0, [deviceMemo("m1", { evaluated: true })]);
  await q.edit("m1", "Webで直した"); // updatedAt はサーバーの今

  const older = await q.sync(0, [deviceMemo("m1", { body: "端末で先に直した", updatedAt: q.nowMs() - 1 })]);
  expect(older.body.changes[0].body).toBe("Webで直した");

  const newer = await q.sync(0, [deviceMemo("m1", { body: "端末で後から直した", updatedAt: q.nowMs() + 1 })]);
  expect(newer.body.changes[0].body).toBe("端末で後から直した");
});

it("本文で負けても、送信の状態と評価済みの印は端末の内容になる", async () => {
  const q = quik("2026-12-17T01:00:00Z");
  await q.record("w1", "Webから");
  await q.edit("w1", "Webで直した");

  const reply = await q.sync(0, [
    deviceMemo("w1", { body: "古い本文", updatedAt: 1, entryPoint: "WEB", deliveries: [delivery("d1", "PENDING")] }),
  ]);
  expect(reply.body.changes[0]).toMatchObject({ body: "Webで直した", evaluated: true });
  expect(reply.body.changes[0].deliveries).toEqual([{ ...delivery("d1", "PENDING"), origin: "DEVICE" }]);
});

it("端末が削除したメモは、Web アプリから消え、添付も取得できない", async () => {
  const q = quik("2026-12-17T01:00:00Z");
  await q.upload("a1", "m1", "png-bytes");
  await q.sync(0, [
    deviceMemo("m1", { archivedAt: 2000, attachments: [{ id: "a1", mimeType: "image/png", fileName: "a.png", sizeBytes: 9 }] }),
  ]);
  expect((await q.download("a1")).status).toBe(200);

  const reply = await q.sync(0, [deviceMemo("m1", { deletedAt: 9000 })]);
  expect(reply.body.changes[0]).toMatchObject({ id: "m1", deletedAt: 9000, body: "", attachments: [] });
  expect(ids(await q.archive())).toEqual([]);
  expect((await q.download("a1")).status).toBe(404);
});

it("削除したメモは、後から編集が届いても復活しない", async () => {
  const q = quik("2026-12-17T01:00:00Z");
  await q.sync(0, [deviceMemo("m1", { evaluated: true })]);
  expect((await q.remove("m1")).status).toBe(200);

  const reply = await q.sync(0, [deviceMemo("m1", { body: "削除の前に直した", updatedAt: q.nowMs() + 1000 })]);
  expect(reply.body.changes[0].deletedAt).toBe(q.nowMs());
  expect(ids(await q.inbox())).toEqual([]);
  expect((await q.upload("a9", "m1", "late")).valueOf()).toBe(409);
});

it("添付を外したメモを送ると、外した添付の実体が消える", async () => {
  const q = quik("2026-12-17T01:00:00Z");
  const file = (id: string) => ({ id, mimeType: "image/png", fileName: `${id}.png`, sizeBytes: 3 });
  await q.upload("a1", "m1", "one");
  await q.upload("a2", "m1", "two");
  await q.sync(0, [deviceMemo("m1", { attachments: [file("a1"), file("a2")] })]);

  await q.sync(0, [deviceMemo("m1", { updatedAt: 2000, attachments: [file("a2")] })]);
  expect((await q.download("a1")).status).toBe(404);
  expect((await q.download("a2")).text).toBe("two");
});

it("実体を送らなかった添付は、端末にだけあるものとして伝わる", async () => {
  const q = quik("2026-12-17T01:00:00Z");
  const big = { id: "big", mimeType: "application/pdf", fileName: "big.pdf", sizeBytes: 30 * 1024 * 1024 };
  await q.sync(0, [deviceMemo("m1", { attachments: [big] })]);

  expect((await q.inbox()).body.memos[0].attachments).toEqual([{ ...big, stored: false }]);
  expect((await q.download("big")).status).toBe(404);
});

it("添付は画像・PDF・MP4の動画だけを、25MBまで受け付ける", async () => {
  const q = quik("2026-12-17T01:00:00Z");
  expect(await q.upload("a1", "m1", "pdf", "application/pdf", "資料.pdf")).toBe(200);
  expect(await q.download("a1")).toMatchObject({ status: 200, text: "pdf", type: "application/pdf" });

  // 端末は X のポストの動画を MP4 で取り込み、ほかの添付と同じように送る。
  expect(await q.upload("m1-x-7_1", "m1", "mp4", "video/mp4", "clip.mp4")).toBe(200);
  expect(await q.download("m1-x-7_1")).toMatchObject({ status: 200, text: "mp4", type: "video/mp4" });

  expect(await q.upload("a2", "m1", "mp3", "audio/mpeg", "a.mp3")).toBe(400);
  expect(await q.upload("a3", "m1", new Uint8Array(25 * 1024 * 1024 + 1))).toBe(413);
  expect(await q.upload("../x", "m1", "bad")).not.toBe(200);
});

it("形の正しくない同期の要求は、何も保存せずに拒否する", async () => {
  const q = quik("2026-12-17T01:00:00Z");
  expect((await q.sync(0, [deviceMemo("m1"), deviceMemo("m2", { entryPoint: "FAX" })])).status).toBe(400);
  expect((await q.sync(0, [deviceMemo("m3", { deliveries: [delivery("d1", "LOST")] })])).status).toBe(400);
  expect((await q.call("POST", "/api/sync", { changes: [] })).status).toBe(400);
  expect(ids(await q.inbox())).toEqual([]);
});

it("削除の印は90日残り、その後に毎日の処理で消える", async () => {
  const q = quik("2026-12-17T01:00:00Z");
  await q.sync(0, [deviceMemo("m1"), deviceMemo("keep")]);
  await q.remove("m1");

  q.advanceDays(90);
  await runCron(new Date(q.nowMs()).toISOString());
  expect(changeIds(await q.sync(0))).toContain("m1");

  q.advanceDays(1);
  await runCron(new Date(q.nowMs()).toISOString());
  expect(changeIds(await q.sync(0))).toEqual(["keep"]);
});

// サーバーの外のプログラム（X の取り込みなど）が、端末から来たメモに添付を足す場合。
const image = (id: string) => ({ id, mimeType: "image/png", fileName: "a.png", sizeBytes: 3 });

it("外のプログラムが既存のメモに足した添付は、更新日時が進んで端末に届く", async () => {
  const q = quik("2026-12-17T01:00:00Z");
  const first = await q.sync(0, [deviceMemo("m1")]);

  expect(await q.upload("m1-x-1", "m1", "png")).toBe(200);
  const next = await q.sync(first.body.cursor);
  expect(changeIds(next)).toEqual(["m1"]);
  const memo = next.body.changes[0];
  expect(memo.updatedAt).toBeGreaterThan(1000);
  expect(memo.attachments).toEqual([{ ...image("m1-x-1"), stored: true }]);
});

it("端末がまだ知らない添付は、端末がそのメモを送り直しても消えない", async () => {
  const q = quik("2026-12-17T01:00:00Z");
  await q.sync(0, [deviceMemo("m1")]);
  await q.upload("m1-x-1", "m1", "png");

  // 添付を受け取る前に、端末がアーカイブや送信の状態の変化で送り直す。
  await q.sync(0, [deviceMemo("m1")]);
  await q.sync(0, [deviceMemo("m1", { updatedAt: 9000, archivedAt: 9000 })]);
  expect((await q.archive()).body.memos[0].attachments).toEqual([{ ...image("m1-x-1"), stored: true }]);
  expect((await q.download("m1-x-1")).text).toBe("png");
});

it("端末が受け取った添付を外して送れば、サーバーからも消える", async () => {
  const q = quik("2026-12-17T01:00:00Z");
  await q.sync(0, [deviceMemo("m1")]);
  await q.upload("m1-x-1", "m1", "png");
  const got = (await q.sync(0)).body.changes[0];

  await q.sync(0, [deviceMemo("m1", { updatedAt: got.updatedAt, attachments: [image("m1-x-1")] })]);
  await q.sync(0, [deviceMemo("m1", { updatedAt: got.updatedAt + 1000 })]);
  expect((await q.inbox()).body.memos[0].attachments).toEqual([]);
  expect((await q.download("m1-x-1")).status).toBe(404);
});

it("端末が自分の添付を先に送ってからメモを送っても、端末の本文の編集は残る", async () => {
  const q = quik("2026-12-17T01:00:00Z");
  await q.sync(0, [deviceMemo("m1")]);

  await q.upload("a1", "m1", "png");
  const reply = await q.sync(0, [deviceMemo("m1", { body: "端末で直した", updatedAt: 5000, attachments: [image("a1")] })]);
  expect(reply.body.changes[0]).toMatchObject({ body: "端末で直した", updatedAt: 5000 });
  expect(reply.body.changes[0].attachments).toEqual([{ ...image("a1"), stored: true }]);
});
