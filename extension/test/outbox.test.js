// 拡張の送信と送信待ちのテスト。`node --test 'extension/test/*.test.js'` で動かす。
import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_BODY_LENGTH, createOutbox, sendMemo } from "../app/outbox.js";

const memo = { id: "m1", body: "本文", createdAt: 1 };
const sendWith = (respond) => sendMemo(async () => respond(), "https://j.example", memo);

function setup(answers) {
  let stored = [];
  let n = 0;
  const sent = [];
  const rejected = [];
  const outbox = createOutbox({
    load: async () => structuredClone(stored),
    put: async (m) => void stored.push(m),
    remove: async (id) => void (stored = stored.filter((m) => m.id !== id)),
    onRejected: (m, message) => rejected.push([m.id, message]),
    send: async (m) => {
      sent.push(m.id);
      return answers.shift() ?? { kind: "sent" };
    },
    newId: () => `m${++n}`,
    now: () => 100,
  });
  return { outbox, sent, rejected, stored: () => stored };
}

test("ログインの Cookie を付け、リダイレクトを追わずに送る", async () => {
  let call;
  const result = await sendMemo(async (url, init) => ((call = { url, init }), Response.json({}, { status: 201 })), "https://j.example", memo);
  assert.deepEqual(result, { kind: "sent" });
  assert.equal(call.url, "https://j.example/api/memos");
  assert.equal(call.init.credentials, "include");
  assert.equal(call.init.redirect, "manual");
  assert.deepEqual(JSON.parse(call.init.body), { ...memo, sourceApp: "Chrome" });
});

test("ログイン画面への転送と 401 は、ログイン切れになる", async () => {
  assert.equal((await sendWith(() => ({ ok: false, type: "opaqueredirect", status: 0 }))).kind, "login");
  assert.equal((await sendWith(() => Response.json({}, { status: 401 }))).kind, "login");
});

test("API に届いたと言えない応答は、後で送り直す", async () => {
  assert.equal((await sendWith(() => { throw new TypeError("Failed to fetch"); })).kind, "offline");
  assert.equal((await sendWith(() => Response.json({ error: "失敗" }, { status: 500 }))).kind, "offline");
  assert.equal((await sendWith(() => new Response("<html>", { status: 403 }))).kind, "offline");
  assert.equal((await sendWith(() => new Response("<html>", { status: 200 }))).kind, "offline");
});

test("400 は理由を返し、もう消したメモの 404 は送り終えたことにする", async () => {
  assert.deepEqual(await sendWith(() => Response.json({ error: "だめ" }, { status: 400 })), { kind: "rejected", message: "だめ" });
  assert.equal((await sendWith(() => Response.json({ error: "メモがない" }, { status: 404 }))).kind, "sent");
});

test("送れたメモは送信待ちに残らない", async () => {
  const { outbox, stored } = setup([]);
  assert.equal((await outbox.add("a")).kind, "sent");
  assert.deepEqual(stored(), []);
});

test("送れなかったメモは残り、同じ id で送り直す", async () => {
  const { outbox, sent, stored } = setup([{ kind: "login" }]);
  assert.equal((await outbox.add("a")).kind, "login");
  assert.deepEqual(stored(), [{ id: "m1", body: "a", createdAt: 100 }]);
  await outbox.flush();
  assert.deepEqual(sent, ["m1", "m1"]);
  assert.equal(await outbox.count(), 0);
});

test("続けて入れても、どのメモも失わず1回ずつ送る", async () => {
  const { outbox, sent, stored } = setup([]);
  const results = await Promise.all([outbox.add("a"), outbox.add("b"), outbox.add("c")]);
  assert.deepEqual(results.map((r) => r.kind), ["sent", "sent", "sent"]);
  assert.deepEqual(sent, ["m1", "m2", "m3"]);
  assert.deepEqual(stored(), []);
});

test("1件の一時的な失敗は、後のメモを止めない", async () => {
  const { outbox, stored } = setup([{ kind: "offline" }, { kind: "offline" }]);
  await outbox.add("a");
  assert.equal((await outbox.add("b")).kind, "sent");
  assert.deepEqual(stored().map((m) => m.id), ["m1"]);
});

test("前の送信が終わらなくても、新しいメモはすぐに端末へ置く", async () => {
  const { outbox, stored } = setup([new Promise(() => {})]);
  outbox.add("a");
  await new Promise((resolve) => setImmediate(resolve));
  outbox.add("b");
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(stored().map((m) => m.body), ["a", "b"]);
});

test("断られたメモは送信待ちに残さず、送り直しのときも知らせる", async () => {
  const { outbox, rejected, stored } = setup([{ kind: "offline" }, { kind: "rejected", message: "だめ" }]);
  await outbox.add("a");
  await outbox.flush();
  assert.deepEqual(rejected, [["m1", "だめ"]]);
  assert.deepEqual(stored(), []);
});

test("長すぎる文字列は、送らずに知らせる", async () => {
  const { outbox, sent, rejected } = setup([]);
  assert.equal((await outbox.add("あ".repeat(MAX_BODY_LENGTH + 1))).kind, "rejected");
  assert.equal(rejected.length, 1);
  assert.deepEqual(sent, []);
});
