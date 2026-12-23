import { expect, it } from "vitest";
import { ids } from "./memo-helpers";
import { bookmarkIds, libraryApp, mediaIds } from "./library-helpers";

// メディアとブックマークを、探す・メモの一覧からたどる。決まりは plans/media-bookmarks/decisions.md の Q11・Q12・Q15 にある。

const START = "2026-12-24T01:00:00Z";

it("探すと、メディアとブックマークも見つかる", async () => {
  const jt = libraryApp(START);
  await jt.add("猫の餌を買う");
  await jt.record("w1", "猫の動画を見た");
  await jt.storedMedia("m1", { title: "猫の写真" });
  await jt.addMedia("m2", { title: "猫の動画" }); // 実体の届いていないメディアは出さない
  await jt.addBookmark("b1", { url: "https://example.com/cats", summary: "猫の飼い方の記事" });
  await jt.addBookmark("b2", { url: "https://example.com/dogs", title: "犬" });

  const found = await jt.search("猫");
  expect(found.status).toBe(200);
  expect((found.body.tasks as { title: string }[]).map((t) => t.title)).toEqual(["猫の餌を買う"]);
  expect(ids(found)).toEqual(["w1"]);
  expect(mediaIds(found)).toEqual(["m1"]);
  expect(bookmarkIds(found)).toEqual(["b1"]);

  // ブックマークは URL でも見つかる。
  expect(bookmarkIds(await jt.search("example.com/dogs"))).toEqual(["b2"]);
});

it("メモの一覧は、そのメモから作ったメディアとブックマークの数を返す", async () => {
  const jt = libraryApp(START);
  await jt.record("memo1", "https://x.com/someone/status/1");
  await jt.record("memo2", "https://example.com/article");
  await jt.record("memo3", "ただのメモ");
  await jt.storedMedia("m1", { sourceMemoId: "memo1" });
  await jt.storedMedia("m2", { sourceMemoId: "memo1" }, "video/mp4");
  await jt.addMedia("m3", { sourceMemoId: "memo1" }); // 実体の届いていないメディアは数えない
  await jt.addBookmark("b1", { url: "https://example.com/linked", sourceMemoId: "memo1" });
  await jt.addBookmark("b2", { url: "https://example.com/article", sourceMemoId: "memo2" });

  const inbox = await jt.inbox();
  expect(inbox.body.mediaCounts).toEqual({ memo1: 2 });
  expect(inbox.body.bookmarkCounts).toEqual({ memo1: 1, memo2: 1 });
  // 今までの項目は変わらない。
  expect(ids(inbox).sort()).toEqual(["memo1", "memo2", "memo3"]);
  expect(inbox.body.taskIds).toEqual({});

  // そのメモのメディアとブックマークは、一覧を元のメモで絞って引く。
  expect(mediaIds(await jt.listMedia("?memoId=memo1")).sort()).toEqual(["m1", "m2"]);
  expect(bookmarkIds(await jt.listBookmarks("?memoId=memo2"))).toEqual(["b2"]);
});

it("元のメモを消しても、メディアとブックマークは残る", async () => {
  const jt = libraryApp(START);
  await jt.record("memo1", "https://example.com/a");
  await jt.storedMedia("m1", { sourceMemoId: "memo1" });
  await jt.addBookmark("b1", { url: "https://example.com/a", sourceMemoId: "memo1" });
  expect((await jt.call("GET", "/api/media/m1")).body.media.sourceMemoId).toBe("memo1");

  expect((await jt.remove("memo1")).status).toBe(200);
  // 消えたメモは指さない。
  expect((await jt.call("GET", "/api/media/m1")).body.media.sourceMemoId).toBeNull();
  expect((await jt.call("GET", "/api/bookmarks/b1")).body.bookmark.sourceMemoId).toBeNull();
  expect(mediaIds(await jt.listMedia())).toEqual(["m1"]);
  expect(bookmarkIds(await jt.listBookmarks())).toEqual(["b1"]);
  expect(await jt.get("/api/media/m1/file")).toMatchObject({ status: 200, text: "m1" });
});
