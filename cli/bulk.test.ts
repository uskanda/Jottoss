import assert from "node:assert/strict";
import { test } from "node:test";
import { addedWhen, titlesFrom } from "./bulk.ts";

test("標準入力の1行を1件として読み、空の行は飛ばす", () => {
  assert.deepEqual(titlesFrom("牛乳を買う\n\n  本を返す  \r\n\n税金の書類を出す\n"), ["牛乳を買う", "本を返す", "税金の書類を出す"]);
});

test("行が無ければ、1件も読まない", () => {
  assert.deepEqual(titlesFrom(" \n\n"), []);
});

test("入れた時期は、日本時間の年と月だけを出す", () => {
  assert.equal(addedWhen("2026-05-14T03:00:00.000Z"), "2026年5月に入れました");
  // UTC では12月31日でも、日本では年が明けている。
  assert.equal(addedWhen("2026-12-31T15:30:00.000Z"), "2027年1月に入れました");
});
