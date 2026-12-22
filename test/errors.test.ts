import { expect, it } from "vitest";
import { jottoss } from "./helpers";

// 画面は、JSON でない応答を Access のログイン切れと見なす。
// サーバー側の失敗まで JSON でない文字列で返すと、ログインし直しを求める誤った表示になる。

it("存在しない API への要求には、JSON で 404 を返す", async () => {
  const jt = jottoss("2026-12-15T01:00:00Z");

  const reply = await jt.call("GET", "/api/no-such-thing");

  expect(reply.status).toBe(404);
  expect(reply.body.error).toEqual(expect.any(String));
});

it("処理中に失敗したときは、JSON で 500 を返す", async () => {
  const broken = {
    prepare() {
      throw new Error("D1 が使えない");
    },
  } as unknown as D1Database;
  const jt = jottoss("2026-12-15T01:00:00Z", { env: { DB: broken } });

  const reply = await jt.list();

  expect(reply.status).toBe(500);
  expect(reply.body.error).toEqual(expect.any(String));
});
