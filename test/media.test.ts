import { expect, it } from "vitest";
import { runCron } from "./helpers";
import { libraryApp, mediaIds } from "./library-helpers";

// メディア（画像と動画）。決まりは plans/media-bookmarks/decisions.md、API の形は api.md にある。

const START = "2026-12-24T01:00:00Z";
const MB = 1024 * 1024;

it("メディアは、作ってから実体を送ると一覧に出て、実体をそのまま取り出せる", async () => {
  const jt = libraryApp(START);
  await jt.record("memo1", "https://x.com/someone/status/1");
  const created = await jt.addMedia("m1", {
    sourceUrl: "https://pbs.twimg.com/media/AAAA.jpg?name=orig",
    pageUrl: "https://x.com/someone/status/1",
    title: " 夕焼け ",
    note: "ポストの本文",
    tags: ["風景"],
    sourceMemoId: "memo1",
  });
  expect(created.status).toBe(201);
  expect(created.body.created).toBe(true);
  expect(created.body.media).toEqual({
    id: "m1",
    file: null,
    thumbnail: null,
    sourceUrl: "https://pbs.twimg.com/media/AAAA.jpg?name=orig",
    pageUrl: "https://x.com/someone/status/1",
    title: "夕焼け",
    note: "ポストの本文",
    tags: ["風景"],
    llmTags: [],
    sourceMemoId: "memo1",
    createdAt: jt.nowMs(),
    updatedAt: jt.nowMs(),
  });
  // 実体が届くまでは一覧に出ない。
  expect(mediaIds(await jt.listMedia())).toEqual([]);

  const createdAt = jt.nowMs();
  jt.advanceSeconds(5);
  const sent = await jt.put(`/api/media/m1/file?fileName=${encodeURIComponent("夕焼け.jpg")}`, "jpeg-bytes", "image/jpeg");
  expect(sent.status).toBe(200);
  expect(sent.body.media).toMatchObject({
    file: { kind: "image", mimeType: "image/jpeg", fileName: "夕焼け.jpg", sizeBytes: 10 },
    createdAt,
    updatedAt: jt.nowMs(),
  });
  expect(mediaIds(await jt.listMedia())).toEqual(["m1"]);
  expect(await jt.get("/api/media/m1/file")).toMatchObject({ status: 200, text: "jpeg-bytes", type: "image/jpeg" });

  // 実体は送り直すと置き換わる。名前を省くと id になる。
  const replaced = await jt.put("/api/media/m1/file", "mp4", "video/mp4");
  expect(replaced.body.media.file).toEqual({ kind: "video", mimeType: "video/mp4", fileName: "m1", sizeBytes: 3 });
  expect(await jt.get("/api/media/m1/file")).toMatchObject({ text: "mp4", type: "video/mp4" });
});

it("同じ取得元URLのメディアは新しく作らず、すでにあるものを返す", async () => {
  const jt = libraryApp(START);
  await jt.addMedia("m1", { sourceUrl: "https://example.com/a.png", title: "最初" });

  // URL は整えてから比べる。ホストの名前の大文字と小文字は区別しない。
  const again = await jt.addMedia("m2", { sourceUrl: "HTTPS://EXAMPLE.com/a.png", title: "2回目" });
  expect(again.status).toBe(200);
  expect(again.body).toMatchObject({ created: false, media: { id: "m1", title: "最初", file: null } });
  expect((await jt.call("GET", "/api/media/m2")).status).toBe(404);

  // 同じ id の送り直しも同じ1件を返し、何も書き換えない。
  const resent = await jt.addMedia("m1", { sourceUrl: "https://example.com/other.png", title: "書き換えない" });
  expect(resent.status).toBe(200);
  expect(resent.body).toMatchObject({ created: false, media: { id: "m1", sourceUrl: "https://example.com/a.png", title: "最初" } });

  // 途中で止まった取り込みは、返った id に実体を送って続ける。
  await jt.put(`/api/media/${again.body.media.id}/file`, "png", "image/png");
  expect((await jt.addMedia("m3", { sourceUrl: "https://example.com/a.png" })).body.media.file).toMatchObject({ kind: "image" });
  expect(mediaIds(await jt.listMedia())).toEqual(["m1"]);

  // 取得元 URL の無いメディアは、いくつでも作れる。
  expect((await jt.addMedia("m4")).status).toBe(201);
  expect((await jt.addMedia("m5")).status).toBe(201);
});

it("実体の届かないメディアは一覧に出ず、24時間たつと毎日の処理で消える", async () => {
  const jt = libraryApp(START);
  await jt.addMedia("pending", { sourceUrl: "https://example.com/p.png", tags: ["一時"] });
  // 過去の日時を渡して作ったものも、作ってから24時間は待つ。
  await jt.addMedia("old", { createdAt: Date.parse("2026-12-01T00:00:00Z") });
  await jt.storedMedia("stored", { sourceUrl: "https://example.com/s.png" });
  expect(mediaIds(await jt.listMedia())).toEqual(["stored"]);

  await runCron("2026-12-24T18:00:00Z"); // 17時間後
  expect((await jt.call("GET", "/api/media/pending")).body.media.file).toBeNull();
  expect((await jt.call("GET", "/api/media/old")).status).toBe(200);

  await runCron("2026-12-25T18:00:00Z"); // 41時間後
  expect((await jt.call("GET", "/api/media/pending")).status).toBe(404);
  expect((await jt.call("GET", "/api/media/old")).status).toBe(404);
  expect((await jt.call("GET", "/api/media/stored")).status).toBe(200);

  // 本人が消したのではないので、同じ id でも同じ取得元 URL でも作り直せる。
  expect((await jt.addMedia("pending", { sourceUrl: "https://example.com/p.png" })).status).toBe(201);
});

it("メディアは画像と動画だけを100MBまで受け、サムネイルは画像だけを5MBまで受ける", async () => {
  const jt = libraryApp(START);
  await jt.addMedia("m1");

  expect((await jt.put("/api/media/m1/file", "%PDF", "application/pdf")).status).toBe(400);
  expect((await jt.put("/api/media/m1/file", "<html>", "text/html")).status).toBe(400);
  expect((await jt.put("/api/media/m1/file", "webm", "video/webm")).status).toBe(200);
  const gif = await jt.put("/api/media/m1/file", "gif", "IMAGE/GIF; charset=binary");
  expect(gif.body.media.file).toMatchObject({ kind: "image", mimeType: "image/gif" });

  // 100MB を超えると名乗る要求は、読まずに断る。
  expect((await jt.put("/api/media/m1/file", "x", "video/mp4", { length: 100 * MB + 1 })).status).toBe(413);
  // 長さを名乗らない要求と、名乗った長さと本体の合わない要求は受けない。
  expect((await jt.put("/api/media/m1/file", "x", "video/mp4", { length: null })).status).toBe(411);
  expect((await jt.put("/api/media/m1/file", "0123456789", "video/mp4", { length: 3 })).status).toBe(400);
  // 断った後も、前の実体がそのまま残る。
  expect((await jt.call("GET", "/api/media/m1")).body.media.file).toMatchObject({ mimeType: "image/gif", sizeBytes: 3 });
  expect(await jt.get("/api/media/m1/file")).toMatchObject({ status: 200, text: "gif" });

  expect((await jt.put("/api/media/m1/thumbnail", "mp4", "video/mp4")).status).toBe(400);
  expect((await jt.put("/api/media/m1/thumbnail", new Uint8Array(5 * MB + 1), "image/jpeg")).status).toBe(413);
  expect((await jt.put("/api/media/m1/thumbnail", "x", "image/jpeg", { length: null })).status).toBe(411);
  const thumbnail = await jt.put("/api/media/m1/thumbnail", "jpeg", "image/jpeg");
  expect(thumbnail.body.media.thumbnail).toEqual({ mimeType: "image/jpeg", sizeBytes: 4 });
  expect(await jt.get("/api/media/m1/thumbnail")).toMatchObject({ status: 200, text: "jpeg", type: "image/jpeg" });
  expect((await jt.call("DELETE", "/api/media/m1/thumbnail")).body.media.thumbnail).toBeNull();
  expect((await jt.get("/api/media/m1/thumbnail")).status).toBe(404);

  expect((await jt.put("/api/media/nothing/file", "x", "image/png")).status).toBe(404);
  expect((await jt.put("/api/media/nothing/thumbnail", "x", "image/png")).status).toBe(404);
  expect((await jt.get("/api/media/nothing/file")).status).toBe(404);
});

it("動画は、範囲を指定して一部だけ取り出せる", async () => {
  const jt = libraryApp(START);
  await jt.addMedia("v1");
  await jt.put("/api/media/v1/file", "0123456789", "video/mp4");

  const part = await jt.get("/api/media/v1/file", { range: "bytes=2-5" });
  expect(part).toMatchObject({ status: 206, text: "2345", type: "video/mp4" });
  expect(part.headers.get("content-range")).toBe("bytes 2-5/10");

  const tail = await jt.get("/api/media/v1/file", { range: "bytes=-3" });
  expect(tail).toMatchObject({ status: 206, text: "789" });
  expect(tail.headers.get("content-range")).toBe("bytes 7-9/10");

  const whole = await jt.get("/api/media/v1/file");
  expect(whole).toMatchObject({ status: 200, text: "0123456789" });
  expect(whole.headers.get("accept-ranges")).toBe("bytes");

  // 変わっていなければ、本体を送り直さない。
  const unchanged = await jt.get("/api/media/v1/file", { "if-none-match": whole.headers.get("etag")! });
  expect(unchanged.status).toBe(304);
});

it("メモの添付を写して、メディアの実体にできる", async () => {
  const jt = libraryApp(START);
  await jt.upload("a1", "memo1", "png-bytes", "image/png", "写真.png");
  await jt.record("memo1", "https://x.com/someone/status/1");
  await jt.addMedia("m1", { sourceMemoId: "memo1" });

  const copied = await jt.call("POST", "/api/media/m1/file", { attachmentId: "a1" });
  expect(copied.status).toBe(200);
  expect(copied.body.media.file).toEqual({ kind: "image", mimeType: "image/png", fileName: "写真.png", sizeBytes: 9 });
  expect(mediaIds(await jt.listMedia())).toEqual(["m1"]);

  // 写しなので、添付を外しても、メモを消しても、メディアの実体は残る。
  expect((await jt.removeAttachment("memo1", "a1")).status).toBe(200);
  expect((await jt.download("a1")).status).toBe(404);
  expect(await jt.get("/api/media/m1/file")).toMatchObject({ status: 200, text: "png-bytes", type: "image/png" });
  await jt.remove("memo1");
  expect(await jt.get("/api/media/m1/file")).toMatchObject({ status: 200, text: "png-bytes" });

  await jt.upload("pdf", "memo2", "%PDF", "application/pdf", "a.pdf");
  await jt.record("memo2", "PDF のメモ");
  expect((await jt.call("POST", "/api/media/m1/file", { attachmentId: "pdf" })).status).toBe(400);
  expect((await jt.call("POST", "/api/media/m1/file", { attachmentId: "nothing" })).status).toBe(404);
  expect((await jt.call("POST", "/api/media/nothing/file", { attachmentId: "pdf" })).status).toBe(404);
  expect((await jt.call("POST", "/api/media/m1/file", {})).status).toBe(400);
});

it("メディアのタイトル・補足文・URL・タグを直せる", async () => {
  const jt = libraryApp(START);
  await jt.addMedia("m1", { sourceUrl: "https://example.com/a.png", pageUrl: "https://example.com/page", title: "前", tags: ["a", "b"] });
  await jt.addMedia("m2", { sourceUrl: "https://example.com/b.png" });

  jt.advanceSeconds(10);
  const edited = await jt.call("PATCH", "/api/media/m1", { title: " 後 ", note: "補足", pageUrl: null, tags: ["b", "c"] });
  expect(edited.status).toBe(200);
  expect(edited.body.media).toMatchObject({
    title: "後",
    note: "補足",
    pageUrl: null,
    sourceUrl: "https://example.com/a.png",
    tags: ["b", "c"],
    updatedAt: jt.nowMs(),
  });
  // 送った項目だけを変える。
  expect((await jt.call("PATCH", "/api/media/m1", { note: "" })).body.media).toMatchObject({ title: "後", note: "", tags: ["b", "c"] });

  // 足すだけ・外すだけの変更は、ほかのタグを残す。付いていないタグを外しても誤りにしない。
  const tagged = await jt.call("POST", "/api/media/m1/tags", { add: ["d"], remove: ["b", "無いタグ"] });
  expect(tagged.body.media.tags).toEqual(["c", "d"]);

  // 取得元 URL は、ほかのメディアと同じにできない。
  expect((await jt.call("PATCH", "/api/media/m1", { sourceUrl: "https://example.com/b.png" })).status).toBe(409);
  expect((await jt.call("PATCH", "/api/media/m1", { sourceUrl: "https://example.com/a.png", title: "同じ URL" })).status).toBe(200);
  expect((await jt.call("PATCH", "/api/media/m1", { sourceUrl: null })).body.media.sourceUrl).toBeNull();

  expect((await jt.call("PATCH", "/api/media/m1", {})).status).toBe(400);
  expect((await jt.call("PATCH", "/api/media/m1", { title: 1 })).status).toBe(400);
  expect((await jt.call("PATCH", "/api/media/nothing", { title: "x" })).status).toBe(404);
  expect((await jt.call("POST", "/api/media/nothing/tags", { add: ["x"] })).status).toBe(404);
});

it("メディアを種類・タグ・語・URL・元のメモで絞り込み、続きを順に読める", async () => {
  const jt = libraryApp(START);
  await jt.record("memo1", "元のメモ");
  await jt.storedMedia("i1", { title: "Cat の写真", tags: ["猫"], sourceUrl: "https://example.com/i1.png" });
  jt.advanceSeconds(1);
  await jt.storedMedia("v1", { note: "子猫の動画", tags: ["猫", "動画"], sourceMemoId: "memo1" }, "video/mp4");
  jt.advanceSeconds(1);
  await jt.storedMedia("i2", { pageUrl: "https://example.com/dogs/1" }, "image/jpeg");

  expect(mediaIds(await jt.listMedia())).toEqual(["i2", "v1", "i1"]);
  expect(mediaIds(await jt.listMedia("?kind=video"))).toEqual(["v1"]);
  expect(mediaIds(await jt.listMedia("?kind=image"))).toEqual(["i2", "i1"]);
  expect(mediaIds(await jt.listMedia(`?tag=${encodeURIComponent("猫")}`))).toEqual(["v1", "i1"]);
  expect(mediaIds(await jt.listMedia("?q=cat"))).toEqual(["i1"]);
  expect(mediaIds(await jt.listMedia(`?q=${encodeURIComponent("子猫")}`))).toEqual(["v1"]);
  expect(mediaIds(await jt.listMedia("?q=dogs"))).toEqual(["i2"]);
  expect(mediaIds(await jt.listMedia(`?sourceUrl=${encodeURIComponent("https://EXAMPLE.com/i1.png")}`))).toEqual(["i1"]);
  expect(mediaIds(await jt.listMedia("?memoId=memo1"))).toEqual(["v1"]);
  expect(mediaIds(await jt.listMedia(`?kind=image&tag=${encodeURIComponent("猫")}`))).toEqual(["i1"]);

  const first = await jt.listMedia("?limit=2");
  expect(mediaIds(first)).toEqual(["i2", "v1"]);
  expect(first.body.nextCursor).toEqual(expect.any(String));
  const rest = await jt.listMedia(`?limit=2&cursor=${encodeURIComponent(first.body.nextCursor)}`);
  expect(mediaIds(rest)).toEqual(["i1"]);
  expect(rest.body.nextCursor).toBeNull();

  // 作るときに渡した日時で並ぶ。同じ日時のものも、続きを読むときに飛ばさず重ねない。
  const longAgo = Date.parse("2020-01-01T00:00:00Z");
  for (const id of ["old-a", "old-b", "old-c"]) await jt.storedMedia(id, { createdAt: longAgo });
  expect(mediaIds(await jt.listMedia())).toEqual(["i2", "v1", "i1", "old-c", "old-b", "old-a"]);
  const page = await jt.listMedia("?limit=4");
  expect(mediaIds(page)).toEqual(["i2", "v1", "i1", "old-c"]);
  expect(mediaIds(await jt.listMedia(`?limit=4&cursor=${encodeURIComponent(page.body.nextCursor)}`))).toEqual(["old-b", "old-a"]);

  expect((await jt.listMedia("?kind=audio")).status).toBe(400);
  expect((await jt.listMedia("?limit=0")).status).toBe(400);
  expect((await jt.listMedia("?limit=201")).status).toBe(400);
  expect((await jt.listMedia("?cursor=nonsense")).status).toBe(400);
  expect((await jt.listMedia("?sourceUrl=nonsense")).status).toBe(400);
});

it("メディアを消すと実体も取り出せなくなり、同じ id では作り直せない", async () => {
  const jt = libraryApp(START);
  await jt.storedMedia("m1", { sourceUrl: "https://example.com/a.png", tags: ["消える"] });
  await jt.put("/api/media/m1/thumbnail", "thumbnail", "image/jpeg");

  const deleted = await jt.call("DELETE", "/api/media/m1");
  expect(deleted.status).toBe(200);
  expect(deleted.body).toEqual({ deleted: true });
  expect((await jt.call("GET", "/api/media/m1")).status).toBe(404);
  expect((await jt.get("/api/media/m1/file")).status).toBe(404);
  expect((await jt.get("/api/media/m1/thumbnail")).status).toBe(404);
  expect(mediaIds(await jt.listMedia())).toEqual([]);
  expect((await jt.call("GET", "/api/tags?kind=media")).body.tags).toEqual([]);
  expect((await jt.call("DELETE", "/api/media/m1")).status).toBe(404);

  // 取り込みをやり直しても、本人が消したものは戻らない。
  expect((await jt.addMedia("m1", { sourceUrl: "https://example.com/a.png" })).status).toBe(404);
  expect((await jt.put("/api/media/m1/file", "png", "image/png")).status).toBe(404);
  // 同じ取得元 URL を、新しい id で入れ直すことはできる。
  expect((await jt.addMedia("m2", { sourceUrl: "https://example.com/a.png" })).status).toBe(201);

  // 消した印は90日残り、その後に毎日の処理で消える。
  await runCron("2027-03-23T18:00:00Z");
  expect((await jt.addMedia("m1")).status).toBe(404);
  await runCron("2027-03-25T18:00:00Z");
  expect((await jt.addMedia("m1")).status).toBe(201);
});

it("メディアの入力が正しくなければ断る", async () => {
  const jt = libraryApp(START);
  expect((await jt.call("POST", "/api/media", {})).status).toBe(400);
  expect((await jt.call("POST", "/api/media", { id: "a/b" })).status).toBe(400);
  expect((await jt.addMedia("m1", { sourceUrl: "ftp://example.com/a.png" })).status).toBe(400);
  expect((await jt.addMedia("m1", { sourceUrl: "URL ではない" })).status).toBe(400);
  expect((await jt.addMedia("m1", { pageUrl: "javascript:alert(1)" })).status).toBe(400);
  expect((await jt.addMedia("m1", { sourceUrl: `https://example.com/${"a".repeat(2000)}` })).status).toBe(400);
  expect((await jt.addMedia("m1", { title: "x".repeat(301) })).status).toBe(400);
  expect((await jt.addMedia("m1", { note: "x".repeat(10_001) })).status).toBe(400);
  expect((await jt.addMedia("m1", { title: 1 })).status).toBe(400);
  expect((await jt.addMedia("m1", { tags: "猫" })).status).toBe(400);
  expect((await jt.addMedia("m1", { tags: ["猫"], tagSource: "robot" })).status).toBe(400);
  expect((await jt.addMedia("m1", { sourceMemoId: "nothing" })).status).toBe(400);
  expect((await jt.addMedia("m1", { createdAt: "yesterday" })).status).toBe(400);
  expect((await jt.call("GET", "/api/media/m1")).status).toBe(404);

  // 未来の日時は、今の時刻に直す。
  expect((await jt.addMedia("m1", { createdAt: jt.nowMs() + 60_000 })).body.media.createdAt).toBe(jt.nowMs());
  expect((await jt.call("POST", "/api/media/m1/tags", {})).status).toBe(400);
  expect((await jt.call("POST", "/api/media/m1/tags", { add: ["x".repeat(51)] })).status).toBe(400);
  expect((await jt.call("POST", "/api/media/m1/tags", { add: ["x"], tagSource: "robot" })).status).toBe(400);
});
