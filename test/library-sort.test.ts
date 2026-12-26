import { expect, it } from "vitest";
import type { Reply } from "./helpers";
import { bookmarkIds, libraryApp, mediaIds } from "./library-helpers";

// メディアとブックマークの一覧の並べ替え。決まりは plans/media-bookmarks/decisions.md の Q16 と Q17、API の形は api.md にある。

const START = "2026-12-26T01:00:00Z";
const SORTS = ["newest", "oldest", "title"] as const;

/** 続きが無くなるまで読み、返った id を順に並べる。 */
async function readAll(list: (query: string) => Promise<Reply>, ids: (reply: Reply) => string[], query: string, limit: number): Promise<string[]> {
  const all: string[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < 30; page++) {
    const reply = await list(`?${query}&limit=${limit}${cursor === null ? "" : `&cursor=${encodeURIComponent(cursor)}`}`);
    expect(reply.status).toBe(200);
    expect(ids(reply).length).toBeLessThanOrEqual(limit);
    all.push(...ids(reply));
    cursor = reply.body.nextCursor;
    if (cursor === null) return all;
  }
  throw new Error("続きが終わらない");
}

it("メディアとブックマークを、新しい順・古い順・タイトルの順に並べ替えられる", async () => {
  const jt = libraryApp(START);
  await jt.addBookmark("b1", { url: "https://example.com/1", title: "cherry" });
  jt.advanceSeconds(1);
  await jt.addBookmark("b2", { url: "https://example.com/2", title: "apple" });
  jt.advanceSeconds(1);
  await jt.addBookmark("b3", { url: "https://example.com/3", title: "banana" });

  // 何も選ばなければ、今までどおり新しい順である。
  expect(bookmarkIds(await jt.listBookmarks())).toEqual(["b3", "b2", "b1"]);
  expect(bookmarkIds(await jt.listBookmarks("?sort=newest"))).toEqual(["b3", "b2", "b1"]);
  expect(bookmarkIds(await jt.listBookmarks("?sort=oldest"))).toEqual(["b1", "b2", "b3"]);
  expect(bookmarkIds(await jt.listBookmarks("?sort=title"))).toEqual(["b2", "b3", "b1"]);

  // 新しい順と古い順は、作るときに渡した日時で並ぶ。
  await jt.addBookmark("old", { url: "https://example.com/old", title: "date", createdAt: Date.parse("2020-01-01T00:00:00Z") });
  expect(bookmarkIds(await jt.listBookmarks("?sort=oldest"))).toEqual(["old", "b1", "b2", "b3"]);
  expect(bookmarkIds(await jt.listBookmarks("?sort=newest"))).toEqual(["b3", "b2", "b1", "old"]);

  await jt.storedMedia("m1", { title: "cherry" });
  jt.advanceSeconds(1);
  await jt.storedMedia("m2", { title: "apple" }, "video/mp4");
  jt.advanceSeconds(1);
  await jt.storedMedia("m3", { title: "banana" });
  // 実体の届いていないメディアは、どの並びにも出ない。
  await jt.addMedia("m4", { title: "aaa" });

  expect(mediaIds(await jt.listMedia())).toEqual(["m3", "m2", "m1"]);
  expect(mediaIds(await jt.listMedia("?sort=newest"))).toEqual(["m3", "m2", "m1"]);
  expect(mediaIds(await jt.listMedia("?sort=oldest"))).toEqual(["m1", "m2", "m3"]);
  expect(mediaIds(await jt.listMedia("?sort=title"))).toEqual(["m2", "m3", "m1"]);
});

it("タイトルの順は英字の大小を区別せず、タイトルの無いものを最後に置く", async () => {
  const jt = libraryApp(START);
  const add = async (id: string, title?: string) => {
    await jt.addBookmark(id, { url: `https://example.com/${id}`, ...(title === undefined ? {} : { title }) });
    jt.advanceSeconds(1);
  };
  await add("b1", "banana");
  await add("b2", "Apple");
  await add("b3");
  await add("b4", "apple");
  await add("b5", "いろは");
  await add("b6");
  await add("b7", "Cherry");

  // Apple と apple は同じタイトルとして新しい順に並べる。英字の後に日本語が来る。タイトルの無いものは最後に、新しい順に並べる。
  expect(bookmarkIds(await jt.listBookmarks("?sort=title"))).toEqual(["b4", "b2", "b1", "b7", "b5", "b6", "b3"]);

  // タイトルを付けると、その位置に移る。外すと最後に戻る。
  await jt.call("PATCH", "/api/bookmarks/b3", { title: "Aardvark" });
  await jt.call("PATCH", "/api/bookmarks/b1", { title: "" });
  expect(bookmarkIds(await jt.listBookmarks("?sort=title"))).toEqual(["b3", "b4", "b2", "b7", "b5", "b6", "b1"]);

  // メディアは、補足文があってもタイトルが無ければ最後に置く。
  await jt.storedMedia("m1", { title: "beta" });
  jt.advanceSeconds(1);
  await jt.storedMedia("m2", { note: "aaa から始まる補足文" });
  jt.advanceSeconds(1);
  await jt.storedMedia("m3", { title: "Alpha" });
  jt.advanceSeconds(1);
  await jt.storedMedia("m4");
  expect(mediaIds(await jt.listMedia("?sort=title"))).toEqual(["m3", "m1", "m4", "m2"]);
});

it("並べ替えた一覧の続きを、飛ばさず重ねずに読める", async () => {
  const jt = libraryApp(START);
  // 同じ日時のもの、同じタイトルのもの、タイトルの無いもの、記号を含むタイトルを混ぜる。
  const longAgo = Date.parse("2020-01-01T00:00:00Z");
  const titles = { a: "same", b: "same", c: "", d: "", e: "x:y", f: "100% & more?", g: "日本語の タイトル", h: "Same" };
  for (const [id, title] of Object.entries(titles)) {
    await jt.addBookmark(id, { url: `https://example.com/${id}`, title, createdAt: longAgo });
    await jt.storedMedia(id, { title, createdAt: longAgo });
  }
  const later = { i: "same", j: "", k: "alpha" };
  for (const [id, title] of Object.entries(later)) {
    jt.advanceSeconds(1);
    await jt.addBookmark(id, { url: `https://example.com/${id}`, title });
    await jt.storedMedia(id, { title });
  }

  const expected = {
    // 同じ日時のものは、id の大きい順に並べる。
    newest: ["k", "j", "i", "h", "g", "f", "e", "d", "c", "b", "a"],
    oldest: ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j", "k"],
    // 同じタイトルのものと、タイトルの無いものは、新しい順に並べる。
    title: ["f", "k", "i", "h", "b", "a", "e", "g", "j", "d", "c"],
  };
  for (const sort of SORTS) {
    expect(bookmarkIds(await jt.listBookmarks(`?sort=${sort}`)), `ブックマークの ${sort}`).toEqual(expected[sort]);
    expect(mediaIds(await jt.listMedia(`?sort=${sort}`)), `メディアの ${sort}`).toEqual(expected[sort]);
    // 11件ちょうどを読んだときは、続きが無いと答える。
    for (const limit of [1, 2, 3, 4, 11]) {
      expect(await readAll(jt.listBookmarks, bookmarkIds, `sort=${sort}`, limit), `ブックマークの ${sort} を${limit}件ずつ`).toEqual(expected[sort]);
      expect(await readAll(jt.listMedia, mediaIds, `sort=${sort}`, limit), `メディアの ${sort} を${limit}件ずつ`).toEqual(expected[sort]);
    }
  }
});

it("並べ替えは絞り込みと一緒に使え、知らない並びと別の並びの続きは断る", async () => {
  const jt = libraryApp(START);
  await jt.addBookmark("b1", { url: "https://example.com/1", title: "zebra", tags: ["読む"] });
  jt.advanceSeconds(1);
  await jt.addBookmark("b2", { url: "https://example.com/2", title: "apple" });
  jt.advanceSeconds(1);
  await jt.addBookmark("b3", { url: "https://example.com/3", title: "mango", tags: ["読む"] });
  jt.advanceSeconds(1);
  await jt.addBookmark("b4", { url: "https://example.org/4", title: "apple pie", tags: ["読む"] });

  const tag = `tag=${encodeURIComponent("読む")}`;
  expect(bookmarkIds(await jt.listBookmarks(`?sort=oldest&${tag}`))).toEqual(["b1", "b3", "b4"]);
  expect(bookmarkIds(await jt.listBookmarks(`?sort=title&${tag}`))).toEqual(["b4", "b3", "b1"]);
  expect(bookmarkIds(await jt.listBookmarks("?sort=title&q=apple"))).toEqual(["b2", "b4"]);
  expect(await readAll(jt.listBookmarks, bookmarkIds, `sort=title&${tag}`, 2)).toEqual(["b4", "b3", "b1"]);
  expect(await readAll(jt.listBookmarks, bookmarkIds, `sort=oldest&${tag}`, 2)).toEqual(["b1", "b3", "b4"]);

  await jt.storedMedia("i1", { title: "b" });
  jt.advanceSeconds(1);
  await jt.storedMedia("v1", { title: "a" }, "video/mp4");
  jt.advanceSeconds(1);
  await jt.storedMedia("i2", { title: "a" }, "image/jpeg");
  expect(mediaIds(await jt.listMedia("?sort=oldest&kind=image"))).toEqual(["i1", "i2"]);
  expect(mediaIds(await jt.listMedia("?sort=title&kind=image"))).toEqual(["i2", "i1"]);
  expect(mediaIds(await jt.listMedia("?sort=title&kind=video"))).toEqual(["v1"]);

  expect((await jt.listBookmarks("?sort=random")).status).toBe(400);
  expect((await jt.listMedia("?sort=updated")).status).toBe(400);

  // 続きを読む位置は、同じ並びの応答のものだけを受ける。sort を省いた要求は、新しい順として扱う。
  for (const [list, name] of [
    [jt.listBookmarks, "ブックマーク"],
    [jt.listMedia, "メディア"],
  ] as const) {
    const cursors: Record<string, string> = {};
    for (const sort of SORTS) {
      cursors[sort] = (await list(`?sort=${sort}&limit=1`)).body.nextCursor;
      expect(cursors[sort], `${name}の ${sort} の続き`).toEqual(expect.any(String));
    }
    for (const sort of SORTS) {
      for (const from of SORTS) {
        const reply = await list(`?sort=${sort}&limit=1&cursor=${encodeURIComponent(cursors[from]!)}`);
        expect(reply.status, `${name}の ${from} の続きを ${sort} で読む`).toBe(sort === from ? 200 : 400);
      }
      const omitted = await list(`?limit=1&cursor=${encodeURIComponent(cursors[sort]!)}`);
      expect(omitted.status, `${name}の ${sort} の続きを sort を省いて読む`).toBe(sort === "newest" ? 200 : 400);
      expect((await list(`?sort=${sort}&cursor=nonsense`)).status).toBe(400);
    }
  }
});
