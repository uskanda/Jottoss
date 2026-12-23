import { describe, expect, it } from "vitest";
import { fromFxTwitter, fxTwitter, type SourceResult } from "../src/xpost";
import { fxPhotos, fxVideo } from "./fixtures/fxtwitter";
import { memoApp } from "./memo-helpers";

// X のポストの読み取り。Quik の server/test/x.test.ts と x-sources.test.ts の FxTwitter の部分を引き継いだ。

const ID = "1800000000000000001";
const POST = { id: ID, media: [], links: [] };

describe("FxTwitterの応答の変換", () => {
  it("画像を表示の順に、X APIのmedia_keyと同じキーで返す。FxTwitterが作る合成画像は除く", () => {
    expect(fromFxTwitter(fxPhotos, ID)?.media).toEqual([
      { key: "3_1800000000000000010", video: false, urls: ["https://pbs.twimg.com/media/AAAA.jpg?name=orig"] },
      { key: "3_1800000000000000011", video: false, urls: ["https://pbs.twimg.com/media/BBBB.png?name=orig"] },
    ]);
  });

  it("リンク先は短縮を解いたURLで、重複と、ポスト自身を指すURLを除く", () => {
    expect(fromFxTwitter(fxPhotos, ID)?.links).toEqual(["https://example.com/article", "https://x.com/other/status/1700000000000000000"]);
  });

  it("動画とGIFはMP4をビットレートの高い順に並べ、m3u8と、twimg.comの下にないURLを除く", () => {
    expect(fromFxTwitter(fxVideo, "1800000000000000002")).toEqual({
      id: "1800000000000000002",
      media: [
        {
          key: "7_1800000000000000020",
          video: true,
          urls: [
            "https://video.twimg.com/ext_tw_video/1800000000000000020/pu/vid/1920x1080/high.mp4?tag=14",
            "https://video.twimg.com/ext_tw_video/1800000000000000020/pu/vid/1280x720/mid.mp4?tag=14",
            "https://video.twimg.com/ext_tw_video/1800000000000000020/pu/vid/480x270/low.mp4?tag=14",
          ],
        },
        { key: "16_1800000000000000021", video: true, urls: ["https://video.twimg.com/tweet_video/GIF.mp4"] },
      ],
      links: [],
    });
  });

  it("ポストを持たない応答は、変換できない", () => {
    expect(fromFxTwitter({ code: 404, message: "NOT_FOUND", tweet: null }, ID)).toBeNull();
    expect(fromFxTwitter("<html></html>", ID)).toBeNull();
  });
});

describe("FxTwitterへの問い合わせ", () => {
  const reply = (status: number, body: unknown = {}) => async () =>
    new Response(typeof body === "string" ? body : JSON.stringify(body), { status });

  it("api.fxtwitter.comのstatusに問い合わせ、読めたポストを返す", async () => {
    const asked: string[] = [];
    const read = fxTwitter(async (url) => {
      asked.push(url);
      return new Response(JSON.stringify(fxPhotos));
    });
    expect((await read(ID)).kind).toBe("post");
    expect(asked).toEqual([`https://api.fxtwitter.com/status/${ID}`]);
  });

  it("404、401、403は、ないと答えたとし、障害、通信の失敗、JSONでない応答は、失敗とする", async () => {
    for (const status of [404, 401, 403]) expect((await fxTwitter(reply(status))(ID)).kind).toBe("missing");
    expect((await fxTwitter(reply(500))(ID)).kind).toBe("failed");
    expect((await fxTwitter(reply(429))(ID)).kind).toBe("failed");
    expect((await fxTwitter(reply(200, "<html>"))(ID)).kind).toBe("failed");
    expect(
      (
        await fxTwitter(async () => {
          throw new Error("network");
        })(ID)
      ).kind,
    ).toBe("failed");
  });
});

describe("サーバーでのポストの読み取り", () => {
  /** 返す結果を順に渡す偽物の手段。呼ばれた回数を数える。 */
  function source(...results: SourceResult[]) {
    let calls = 0;
    const read = async () => {
      calls++;
      return results.shift() ?? { kind: "failed" as const, message: "もう無い" };
    };
    return { read, calls: () => calls };
  }

  it("読めたポストを返し、7日のあいだは問い合わせずにキャッシュから返す", async () => {
    const fx = source({ kind: "post", post: POST }, { kind: "post", post: POST });
    const jt = memoApp("2026-12-21T01:00:00Z", { xSource: fx.read });
    expect((await jt.xPost(ID)).body).toEqual({ post: POST, source: "fxtwitter" });
    jt.advanceDays(6);
    expect((await jt.xPost(ID)).body).toEqual({ post: POST, source: "fxtwitter" });
    expect(fx.calls()).toBe(1);
    jt.advanceDays(1);
    await jt.xPost(ID);
    expect(fx.calls()).toBe(2);
  });

  it("ないと答えたポストは読めないとし、6時間は問い合わせ直さない", async () => {
    const fx = source({ kind: "missing", message: "ない" }, { kind: "post", post: POST });
    const jt = memoApp("2026-12-21T01:00:00Z", { xSource: fx.read });
    expect((await jt.xPost(ID)).body).toEqual({ failure: "PERMANENT", message: "ない" });
    jt.advanceSeconds(5 * 60 * 60);
    expect((await jt.xPost(ID)).body).toMatchObject({ failure: "PERMANENT" });
    jt.advanceSeconds(60 * 60);
    expect((await jt.xPost(ID)).body).toEqual({ post: POST, source: "fxtwitter" });
  });

  it("通信の失敗は一時的な失敗とし、キャッシュしない", async () => {
    const fx = source({ kind: "failed", message: "落ちている" }, { kind: "post", post: POST });
    const jt = memoApp("2026-12-21T01:00:00Z", { xSource: fx.read });
    expect((await jt.xPost(ID)).body).toEqual({ failure: "TEMPORARY", message: "落ちている" });
    expect((await jt.xPost(ID)).body).toEqual({ post: POST, source: "fxtwitter" });
  });

  it("ポストのidが19桁以下の数字でなければ、問い合わせない", async () => {
    const fx = source();
    const jt = memoApp("2026-12-21T01:00:00Z", { xSource: fx.read });
    expect((await jt.xPost("abc")).body).toMatchObject({ failure: "PERMANENT" });
    expect((await jt.xPost("12345678901234567890")).body).toMatchObject({ failure: "PERMANENT" });
    expect(fx.calls()).toBe(0);
  });
});

describe("ポストの本文と書いた人", () => {
  it("ポストの本文と書いた人を、任意の項目として返す", async () => {
    const jt = memoApp("2026-12-24T01:00:00Z", { xSource: fxTwitter(async () => new Response(JSON.stringify(fxPhotos))) });
    const read = await jt.xPost(ID);
    expect(read.body.source).toBe("fxtwitter");
    expect(read.body.post).toMatchObject({
      id: ID,
      links: ["https://example.com/article", "https://x.com/other/status/1700000000000000000"],
      text: "写真2枚と記事 https://example.com/article #tag",
      authorName: "someone",
      authorHandle: "someone",
    });
    expect(read.body.post.media).toHaveLength(2);
    // キャッシュから返すときも同じ項目を返す。
    expect((await jt.xPost(ID)).body.post).toEqual(read.body.post);

    // 本文や書いた人の無い応答でも読める。無い項目は付けない。
    const bare = memoApp("2026-12-24T01:00:00Z", { xSource: fxTwitter(async () => new Response(JSON.stringify({ tweet: { text: 1, author: "x" } }))) });
    expect((await bare.xPost("1800000000000000009")).body.post).toEqual({ id: "1800000000000000009", media: [], links: [] });
  });
});

describe("動画のサムネイル", () => {
  const read = (body: unknown) => memoApp("2026-12-24T01:00:00Z", { xSource: fxTwitter(async () => new Response(JSON.stringify(body))) });

  it("動画とGIFのサムネイルのURLを、任意の項目として返す", async () => {
    const video = await read(fxVideo).xPost("1800000000000000002");
    expect(video.body.post.media).toEqual([
      {
        key: "7_1800000000000000020",
        video: true,
        urls: [
          "https://video.twimg.com/ext_tw_video/1800000000000000020/pu/vid/1920x1080/high.mp4?tag=14",
          "https://video.twimg.com/ext_tw_video/1800000000000000020/pu/vid/1280x720/mid.mp4?tag=14",
          "https://video.twimg.com/ext_tw_video/1800000000000000020/pu/vid/480x270/low.mp4?tag=14",
        ],
        thumbnailUrl: "https://pbs.twimg.com/ext_tw_video_thumb/1800000000000000020/pu/img/thumb.jpg",
      },
      {
        key: "16_1800000000000000021",
        video: true,
        urls: ["https://video.twimg.com/tweet_video/GIF.mp4"],
        thumbnailUrl: "https://pbs.twimg.com/tweet_video_thumb/GIF.jpg",
      },
    ]);

    // 画像には付けない。
    expect((await read(fxPhotos).xPost(ID)).body.post.media).toEqual([
      { key: "3_1800000000000000010", video: false, urls: ["https://pbs.twimg.com/media/AAAA.jpg?name=orig"] },
      { key: "3_1800000000000000011", video: false, urls: ["https://pbs.twimg.com/media/BBBB.png?name=orig"] },
    ]);

    // twimg.com の下にない URL は、取得させないので付けない。
    const outside = {
      tweet: { media: { all: [{ type: "video", id: "30", url: "https://video.twimg.com/a.mp4", thumbnail_url: "https://evil.example.com/t.jpg" }] } },
    };
    expect((await read(outside).xPost("1800000000000000003")).body.post.media).toEqual([
      { key: "7_30", video: true, urls: ["https://video.twimg.com/a.mp4"] },
    ]);
  });
});
