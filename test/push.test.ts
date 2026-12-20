import { env } from "cloudflare:workers";
import { expect, it } from "vitest";
import { runWeeklyPush, type Pusher } from "../src/notify";
import { jottoss, runCron } from "./helpers";

const SUBSCRIPTION = {
  endpoint: "https://fcm.googleapis.com/fcm/send/abc123",
  keys: { p256dh: "BNcR...", auth: "tBHI..." },
};

/** プッシュの届け先の代わり。送った先を覚え、gone に入れた先は消えたことにする。 */
function fakePusher() {
  const sent: string[] = [];
  const gone = new Set<string>();
  const pusher: Pusher = async ({ endpoint }) => {
    sent.push(endpoint);
    return gone.has(endpoint) ? "gone" : "sent";
  };
  return { pusher, sent, gone };
}

const SUNDAY_20 = new Date("2026-12-20T11:00:00Z"); // 東京 12-20（日）20:00

/** 寝かせのタスクが1件ある状態を作る。 */
async function withDormantTask() {
  const jt = jottoss("2026-12-01T01:00:00Z");
  await jt.add("古いタスク");
  await runCron("2026-12-08T18:00:00Z");
  return jt;
}

it("通知を受け取る登録をすると、見直すものがある週に通知が届く", async () => {
  const jt = await withDormantTask();
  const push = fakePusher();

  expect((await jt.call("POST", "/api/push/subscriptions", SUBSCRIPTION)).status).toBe(201);
  expect((await jt.call("POST", "/api/push/subscriptions", SUBSCRIPTION)).status).toBe(201);
  await runWeeklyPush(env, SUNDAY_20, push.pusher);

  expect(push.sent).toEqual([SUBSCRIPTION.endpoint]);
});

it("見直すものが無い週は通知しない", async () => {
  const jt = jottoss("2026-12-15T01:00:00Z");
  await jt.add("今やるタスク");
  await jt.call("POST", "/api/push/subscriptions", SUBSCRIPTION);
  const push = fakePusher();

  await runWeeklyPush(env, SUNDAY_20, push.pusher);

  expect(push.sent).toEqual([]);
});

it("今週のレビューを開いたが仕分けていなければ、また通知する。仕分け終えたら通知しない", async () => {
  const jt = await withDormantTask();
  await jt.call("POST", "/api/push/subscriptions", SUBSCRIPTION);
  jt.setNow("2026-12-14T01:00:00Z"); // 同じ週の月曜
  const [task] = (await jt.review()).body.tasks;

  const push = fakePusher();
  await runWeeklyPush(env, SUNDAY_20, push.pusher);
  expect(push.sent).toHaveLength(1);

  await jt.sort(task.id, "drop");
  await runWeeklyPush(env, SUNDAY_20, push.pusher);
  expect(push.sent).toHaveLength(1);
});

it("登録を外すと通知は届かない", async () => {
  const jt = await withDormantTask();
  await jt.call("POST", "/api/push/subscriptions", SUBSCRIPTION);

  expect((await jt.call("DELETE", "/api/push/subscriptions", { endpoint: SUBSCRIPTION.endpoint })).status).toBe(200);
  const push = fakePusher();
  await runWeeklyPush(env, SUNDAY_20, push.pusher);

  expect(push.sent).toEqual([]);
});

it("届け先がもう無いと分かった登録は消す", async () => {
  const jt = await withDormantTask();
  await jt.call("POST", "/api/push/subscriptions", SUBSCRIPTION);
  const push = fakePusher();
  push.gone.add(SUBSCRIPTION.endpoint);

  await runWeeklyPush(env, SUNDAY_20, push.pusher);
  await runWeeklyPush(env, SUNDAY_20, push.pusher);

  expect(push.sent).toEqual([SUBSCRIPTION.endpoint]);
});

it("届け先は https の URL でなければ登録できない", async () => {
  const jt = jottoss("2026-12-15T01:00:00Z");

  const bad = await jt.call("POST", "/api/push/subscriptions", { ...SUBSCRIPTION, endpoint: "http://example.com/x" });

  expect(bad.status).toBe(400);
});

it("通知の公開鍵を返す。鍵を設定していなければ 503 を返す", async () => {
  const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const jwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
  const raw = new Uint8Array((await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer);
  const expected = btoa(String.fromCharCode(...raw)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

  const configured = jottoss("2026-12-15T01:00:00Z", { env: { VAPID_KEY: JSON.stringify(jwk) } });
  expect(await configured.call("GET", "/api/push/key")).toEqual({ status: 200, body: { key: expected } });

  const missing = jottoss("2026-12-15T01:00:00Z");
  expect((await missing.call("GET", "/api/push/key")).status).toBe(503);
});
