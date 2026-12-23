import { expect, it } from "vitest";
import { runCron } from "./helpers";
import { bookmarkIds, libraryApp } from "./library-helpers";

// ブックマーク（Web ページ）。決まりは plans/media-bookmarks/decisions.md、API の形は api.md にある。

const START = "2026-12-24T01:00:00Z";
const MB = 1024 * 1024;

it("ブックマークは URL・タイトル・要約文・補足文・タグを持ち、新しい順で一覧に出る", async () => {
  const jt = libraryApp(START);
  await jt.record("memo1", "https://example.com/article");
  const created = await jt.addBookmark("b1", {
    url: "https://example.com/article",
    title: " 記事のタイトル ",
    summary: "要約文",
    note: "補足文",
    tags: ["読む"],
    sourceMemoId: "memo1",
  });
  expect(created.status).toBe(201);
  expect(created.body.created).toBe(true);
  expect(created.body.bookmark).toEqual({
    id: "b1",
    url: "https://example.com/article",
    title: "記事のタイトル",
    summary: "要約文",
    note: "補足文",
    thumbnail: null,
    tags: ["読む"],
    llmTags: [],
    sourceMemoId: "memo1",
    createdAt: jt.nowMs(),
    updatedAt: jt.nowMs(),
  });

  jt.advanceSeconds(1);
  // URL のほかは省ける。
  expect((await jt.addBookmark("b2", { url: "https://example.org" })).status).toBe(201);
  expect(bookmarkIds(await jt.listBookmarks())).toEqual(["b2", "b1"]);
  expect((await jt.call("GET", "/api/bookmarks/b2")).body.bookmark).toMatchObject({
    url: "https://example.org/",
    title: "",
    summary: "",
    note: "",
    tags: [],
    sourceMemoId: null,
  });
});

it("同じ URL のブックマークは新しく作らず、すでにあるものを返す", async () => {
  const jt = libraryApp(START);
  await jt.record("memo1", "ポスト1");
  await jt.record("memo2", "ポスト2");
  await jt.addBookmark("b1", { url: "https://example.com/article", title: "最初", sourceMemoId: "memo1" });

  // 別々のメモが同じ記事を指しても、1件のままにする。URL は整えてから比べる。
  const again = await jt.addBookmark("b2", { url: "HTTPS://Example.com/article", title: "2回目", sourceMemoId: "memo2" });
  expect(again.status).toBe(200);
  expect(again.body).toMatchObject({ created: false, bookmark: { id: "b1", title: "最初", sourceMemoId: "memo1" } });
  expect((await jt.call("GET", "/api/bookmarks/b2")).status).toBe(404);

  // 同じ id の送り直しも同じ1件を返し、何も書き換えない。
  const resent = await jt.addBookmark("b1", { url: "https://example.com/other", title: "書き換えない" });
  expect(resent.status).toBe(200);
  expect(resent.body).toMatchObject({ created: false, bookmark: { url: "https://example.com/article", title: "最初" } });
  expect(bookmarkIds(await jt.listBookmarks())).toEqual(["b1"]);

  // 引数の違う URL は、別のブックマークになる。
  expect((await jt.addBookmark("b3", { url: "https://example.com/article?page=2" })).status).toBe(201);
});

it("ブックマークにサムネイルを付け、取り出し、外せる", async () => {
  const jt = libraryApp(START);
  await jt.addBookmark("b1", { url: "https://example.com/" });

  jt.advanceSeconds(3);
  const sent = await jt.put("/api/bookmarks/b1/thumbnail", "jpeg-bytes", "image/jpeg");
  expect(sent.status).toBe(200);
  expect(sent.body.bookmark).toMatchObject({ thumbnail: { mimeType: "image/jpeg", sizeBytes: 10 }, updatedAt: jt.nowMs() });
  expect(await jt.get("/api/bookmarks/b1/thumbnail")).toMatchObject({ status: 200, text: "jpeg-bytes", type: "image/jpeg" });
  expect((await jt.listBookmarks()).body.bookmarks[0].thumbnail).toEqual({ mimeType: "image/jpeg", sizeBytes: 10 });

  // 画像だけを 5MB まで受ける。断った後も、前のサムネイルが残る。
  expect((await jt.put("/api/bookmarks/b1/thumbnail", "<html>", "text/html")).status).toBe(400);
  expect((await jt.put("/api/bookmarks/b1/thumbnail", "mp4", "video/mp4")).status).toBe(400);
  expect((await jt.put("/api/bookmarks/b1/thumbnail", "x", "image/png", { length: 5 * MB + 1 })).status).toBe(413);
  expect((await jt.put("/api/bookmarks/b1/thumbnail", "x", "image/png", { length: null })).status).toBe(411);
  expect((await jt.put("/api/bookmarks/nothing/thumbnail", "x", "image/png")).status).toBe(404);
  expect(await jt.get("/api/bookmarks/b1/thumbnail")).toMatchObject({ status: 200, text: "jpeg-bytes" });

  const removed = await jt.call("DELETE", "/api/bookmarks/b1/thumbnail");
  expect(removed.status).toBe(200);
  expect(removed.body.bookmark.thumbnail).toBeNull();
  expect((await jt.get("/api/bookmarks/b1/thumbnail")).status).toBe(404);
  expect((await jt.get("/api/bookmarks/nothing/thumbnail")).status).toBe(404);
});

it("ブックマークの項目とタグを直せる。URL はほかのブックマークと同じにできない", async () => {
  const jt = libraryApp(START);
  await jt.addBookmark("b1", { url: "https://example.com/a", title: "前", summary: "前の要約", tags: ["a"] });
  await jt.addBookmark("b2", { url: "https://example.com/b" });

  jt.advanceSeconds(10);
  const edited = await jt.call("PATCH", "/api/bookmarks/b1", { title: " 後 ", summary: "後の要約", note: "補足", tags: ["b"] });
  expect(edited.status).toBe(200);
  expect(edited.body.bookmark).toMatchObject({
    url: "https://example.com/a",
    title: "後",
    summary: "後の要約",
    note: "補足",
    tags: ["b"],
    updatedAt: jt.nowMs(),
  });
  // 送った項目だけを変える。
  expect((await jt.call("PATCH", "/api/bookmarks/b1", { summary: "" })).body.bookmark).toMatchObject({ title: "後", summary: "", note: "補足" });
  expect((await jt.call("POST", "/api/bookmarks/b1/tags", { add: ["c"], remove: ["無いタグ"] })).body.bookmark.tags).toEqual(["b", "c"]);

  expect((await jt.call("PATCH", "/api/bookmarks/b1", { url: "https://example.com/b" })).status).toBe(409);
  expect((await jt.call("PATCH", "/api/bookmarks/b1", { url: "https://example.com/c" })).body.bookmark.url).toBe("https://example.com/c");
  // 空いた URL は、新しいブックマークに使える。
  expect((await jt.addBookmark("b3", { url: "https://example.com/a" })).status).toBe(201);

  expect((await jt.call("PATCH", "/api/bookmarks/b1", { url: null })).status).toBe(400);
  expect((await jt.call("PATCH", "/api/bookmarks/b1", {})).status).toBe(400);
  expect((await jt.call("PATCH", "/api/bookmarks/nothing", { title: "x" })).status).toBe(404);
  expect((await jt.call("POST", "/api/bookmarks/nothing/tags", { add: ["x"] })).status).toBe(404);
});

it("ブックマークをタグ・語・URL・元のメモで絞り込み、続きを順に読める", async () => {
  const jt = libraryApp(START);
  await jt.record("memo1", "元のメモ");
  await jt.addBookmark("b1", { url: "https://example.com/rust", title: "Rust の記事", tags: ["技術"] });
  jt.advanceSeconds(1);
  await jt.addBookmark("b2", { url: "https://example.org/recipe", summary: "カレーの作り方", tags: ["料理"], sourceMemoId: "memo1" });
  jt.advanceSeconds(1);
  await jt.addBookmark("b3", { url: "https://example.net/", note: "あとで読む", tags: ["技術", "読む"] });

  expect(bookmarkIds(await jt.listBookmarks())).toEqual(["b3", "b2", "b1"]);
  expect(bookmarkIds(await jt.listBookmarks(`?tag=${encodeURIComponent("技術")}`))).toEqual(["b3", "b1"]);
  expect(bookmarkIds(await jt.listBookmarks("?q=rust"))).toEqual(["b1"]);
  expect(bookmarkIds(await jt.listBookmarks(`?q=${encodeURIComponent("カレー")}`))).toEqual(["b2"]);
  expect(bookmarkIds(await jt.listBookmarks(`?q=${encodeURIComponent("あとで")}`))).toEqual(["b3"]);
  expect(bookmarkIds(await jt.listBookmarks("?q=example.org"))).toEqual(["b2"]);
  expect(bookmarkIds(await jt.listBookmarks(`?url=${encodeURIComponent("https://EXAMPLE.org/recipe")}`))).toEqual(["b2"]);
  expect(bookmarkIds(await jt.listBookmarks(`?url=${encodeURIComponent("https://example.org/none")}`))).toEqual([]);
  expect(bookmarkIds(await jt.listBookmarks("?memoId=memo1"))).toEqual(["b2"]);

  const first = await jt.listBookmarks("?limit=2");
  expect(bookmarkIds(first)).toEqual(["b3", "b2"]);
  expect(first.body.nextCursor).toEqual(expect.any(String));
  const rest = await jt.listBookmarks(`?limit=2&cursor=${encodeURIComponent(first.body.nextCursor)}`);
  expect(bookmarkIds(rest)).toEqual(["b1"]);
  expect(rest.body.nextCursor).toBeNull();

  // 作るときに渡した日時で並ぶ。
  await jt.addBookmark("old", { url: "https://example.com/old", createdAt: Date.parse("2020-01-01T00:00:00Z") });
  expect(bookmarkIds(await jt.listBookmarks())).toEqual(["b3", "b2", "b1", "old"]);

  expect((await jt.listBookmarks("?limit=0")).status).toBe(400);
  expect((await jt.listBookmarks("?limit=201")).status).toBe(400);
  expect((await jt.listBookmarks("?cursor=nonsense")).status).toBe(400);
  expect((await jt.listBookmarks("?url=nonsense")).status).toBe(400);
});

it("ブックマークを消すとサムネイルも取り出せなくなり、同じ id では作り直せない", async () => {
  const jt = libraryApp(START);
  await jt.addBookmark("b1", { url: "https://example.com/a", tags: ["消える"] });
  await jt.put("/api/bookmarks/b1/thumbnail", "thumbnail", "image/png");

  const deleted = await jt.call("DELETE", "/api/bookmarks/b1");
  expect(deleted.status).toBe(200);
  expect(deleted.body).toEqual({ deleted: true });
  expect((await jt.call("GET", "/api/bookmarks/b1")).status).toBe(404);
  expect((await jt.get("/api/bookmarks/b1/thumbnail")).status).toBe(404);
  expect(bookmarkIds(await jt.listBookmarks())).toEqual([]);
  expect((await jt.call("GET", "/api/tags?kind=bookmark")).body.tags).toEqual([]);
  expect((await jt.call("DELETE", "/api/bookmarks/b1")).status).toBe(404);

  // 取り込みをやり直しても、本人が消したものは戻らない。
  expect((await jt.addBookmark("b1", { url: "https://example.com/a" })).status).toBe(404);
  // 同じ URL を、新しい id で入れ直すことはできる。
  expect((await jt.addBookmark("b2", { url: "https://example.com/a" })).status).toBe(201);

  // 消した印は90日残り、その後に毎日の処理で消える。
  await runCron("2027-03-23T18:00:00Z");
  expect((await jt.addBookmark("b1", { url: "https://example.com/again" })).status).toBe(404);
  await runCron("2027-03-25T18:00:00Z");
  expect((await jt.addBookmark("b1", { url: "https://example.com/again" })).status).toBe(201);
});

it("ブックマークの入力が正しくなければ断る", async () => {
  const jt = libraryApp(START);
  expect((await jt.call("POST", "/api/bookmarks", { url: "https://example.com/" })).status).toBe(400);
  expect((await jt.addBookmark("b1")).status).toBe(400);
  expect((await jt.addBookmark("a/b", { url: "https://example.com/" })).status).toBe(400);
  expect((await jt.addBookmark("b1", { url: "ftp://example.com/" })).status).toBe(400);
  expect((await jt.addBookmark("b1", { url: "URL ではない" })).status).toBe(400);
  expect((await jt.addBookmark("b1", { url: `https://example.com/${"a".repeat(2000)}` })).status).toBe(400);
  const url = "https://example.com/";
  expect((await jt.addBookmark("b1", { url, title: "x".repeat(301) })).status).toBe(400);
  expect((await jt.addBookmark("b1", { url, summary: "x".repeat(2001) })).status).toBe(400);
  expect((await jt.addBookmark("b1", { url, note: "x".repeat(10_001) })).status).toBe(400);
  expect((await jt.addBookmark("b1", { url, summary: ["要約"] })).status).toBe(400);
  expect((await jt.addBookmark("b1", { url, tags: "読む" })).status).toBe(400);
  expect((await jt.addBookmark("b1", { url, tags: ["読む"], tagSource: "robot" })).status).toBe(400);
  expect((await jt.addBookmark("b1", { url, sourceMemoId: "nothing" })).status).toBe(400);
  expect((await jt.addBookmark("b1", { url, createdAt: -1 })).status).toBe(400);
  expect((await jt.call("GET", "/api/bookmarks/b1")).status).toBe(404);

  // 上限ちょうどは受ける。
  const full = await jt.addBookmark("b1", { url, title: "x".repeat(300), summary: "x".repeat(2000), note: "x".repeat(10_000) });
  expect(full.status).toBe(201);
  expect((await jt.call("POST", "/api/bookmarks/b1/tags", {})).status).toBe(400);
});
