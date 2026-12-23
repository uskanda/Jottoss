import { expect, it } from "vitest";
import { libraryApp } from "./library-helpers";

// メディアとブックマークのタグ。決まりは plans/media-bookmarks/decisions.md の Q9 と Q10 にある。

const START = "2026-12-24T01:00:00Z";

it("LLM が付けたタグは承認を待たずに付き、どれが LLM のタグかを返す", async () => {
  const jt = libraryApp(START);
  const created = await jt.addMedia("m1", { tags: ["風景", "夕焼け"], tagSource: "llm" });
  expect(created.body.media).toMatchObject({ tags: ["夕焼け", "風景"], llmTags: ["夕焼け", "風景"] });

  // 本人が足したタグは、LLM のタグにならない。
  const added = await jt.call("POST", "/api/media/m1/tags", { add: ["お気に入り"] });
  expect(added.body.media).toMatchObject({ tags: ["お気に入り", "夕焼け", "風景"], llmTags: ["夕焼け", "風景"] });
  // すでに付いているタグを足し直しても、付けたものは変わらない。
  const readded = await jt.call("POST", "/api/media/m1/tags", { add: ["お気に入り"], tagSource: "llm" });
  expect(readded.body.media.llmTags).toEqual(["夕焼け", "風景"]);

  // 付け直しでは、残したタグの付けたものは変わらず、新しいタグは本人のタグになる。
  const retagged = await jt.call("PATCH", "/api/media/m1", { tags: ["風景", "空"] });
  expect(retagged.body.media).toMatchObject({ tags: ["空", "風景"], llmTags: ["風景"] });

  // LLM のタグだけを付け直せる。本人のタグは残る。
  const replaced = await jt.call("POST", "/api/media/m1/tags", { remove: retagged.body.media.llmTags, add: ["雲"], tagSource: "llm" });
  expect(replaced.body.media).toMatchObject({ tags: ["空", "雲"], llmTags: ["雲"] });

  const bookmark = await jt.addBookmark("b1", { url: "https://example.com/", tags: ["技術"], tagSource: "llm" });
  expect(bookmark.body.bookmark).toMatchObject({ tags: ["技術"], llmTags: ["技術"] });
  const mixed = await jt.call("POST", "/api/bookmarks/b1/tags", { add: ["読む"] });
  expect(mixed.body.bookmark).toMatchObject({ tags: ["技術", "読む"], llmTags: ["技術"] });
  expect((await jt.listBookmarks()).body.bookmarks[0]).toMatchObject({ tags: ["技術", "読む"], llmTags: ["技術"] });
});

it("タグの一覧は今までどおりタスク・プロジェクト・メモを数え、メディアとブックマークは種類を指定して引く", async () => {
  const jt = libraryApp(START);
  await jt.add("記事をまとめる", { tags: ["読む"] });
  await jt.record("w1", "メモ", { tags: ["読む"] });
  await jt.storedMedia("m1", { tags: ["風景", "読む"] });
  await jt.storedMedia("m2", { tags: ["風景"], tagSource: "llm" });
  await jt.addMedia("m3", { tags: ["未着"] }); // 実体の届いていないメディアは数えない
  await jt.addBookmark("b1", { url: "https://example.com/", tags: ["技術", "読む"] });

  expect((await jt.call("GET", "/api/tags")).body.tags).toEqual([{ name: "読む", count: 2 }]);
  expect((await jt.call("GET", "/api/tags?kind=media")).body.tags).toEqual([
    { name: "読む", count: 1 },
    { name: "風景", count: 2 },
  ]);
  expect((await jt.call("GET", "/api/tags?kind=bookmark")).body.tags).toEqual([
    { name: "技術", count: 1 },
    { name: "読む", count: 1 },
  ]);
  expect((await jt.call("GET", "/api/tags?kind=photo")).status).toBe(400);
});

it("メディアだけが使うタグは、タスクのタグを付け直しても消えない", async () => {
  const jt = libraryApp(START);
  await jt.storedMedia("m1", { tags: ["風景"] });
  await jt.addBookmark("b1", { url: "https://example.com/", tags: ["技術"] });
  const task = (await jt.add("タスク", { tags: ["一時"] })).body.task;

  // タスクのタグを外すと、どこからも使われなくなったタグの掃除が動く。
  await jt.patch(task.id, { tags: [] });
  await jt.record("w1", "メモ", { tags: ["一時"] });
  await jt.remove("w1");

  expect((await jt.call("GET", "/api/media/m1")).body.media.tags).toEqual(["風景"]);
  expect((await jt.call("GET", "/api/bookmarks/b1")).body.bookmark.tags).toEqual(["技術"]);
  expect((await jt.call("GET", "/api/tags?kind=media")).body.tags).toEqual([{ name: "風景", count: 1 }]);
});
