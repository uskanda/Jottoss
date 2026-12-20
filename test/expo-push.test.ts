import { env } from "cloudflare:workers";
import { expect, it } from "vitest";
import { expoSender, runWeeklyExpoPush, type ExpoSender } from "../src/expo-push";
import { jottoss, runCron } from "./helpers";

// Android アプリ（Expo）の端末は、Expo の通知サービスのトークンで届け先を登録する。

const TOKEN = "ExponentPushToken[xxxxxxxxxxxxxxxxxxxxxx]";
const SUNDAY_20 = new Date("2026-12-20T11:00:00Z"); // 東京 12-20（日）20:00

/** 通知サービスの代わり。送った先を覚え、gone に入れたトークンは端末から消えたことにする。 */
function fakeSender() {
  const sent: string[][] = [];
  const gone = new Set<string>();
  const sender: ExpoSender = async (tokens) => {
    sent.push(tokens);
    return tokens.filter((t) => gone.has(t));
  };
  return { sender, sent, gone };
}

async function withDormantTask() {
  const jt = jottoss("2026-12-01T01:00:00Z");
  await jt.add("古いタスク");
  await runCron("2026-12-08T18:00:00Z");
  return jt;
}

it("アプリの端末を登録すると、見直すものがある週に通知が届く", async () => {
  const jt = await withDormantTask();
  expect((await jt.call("POST", "/api/push/expo", { token: TOKEN })).status).toBe(201);
  expect((await jt.call("POST", "/api/push/expo", { token: TOKEN })).status).toBe(201); // 送り直しても1件
  const push = fakeSender();

  await runWeeklyExpoPush(env, SUNDAY_20, push.sender);

  expect(push.sent).toEqual([[TOKEN]]);
});

it("見直すものが無い週は、アプリにも通知しない", async () => {
  const jt = jottoss("2026-12-15T01:00:00Z");
  await jt.add("今やるタスク");
  await jt.call("POST", "/api/push/expo", { token: TOKEN });
  const push = fakeSender();

  await runWeeklyExpoPush(env, SUNDAY_20, push.sender);

  expect(push.sent).toEqual([]);
});

it("登録を外した端末と、アプリを消した端末には送らない", async () => {
  const jt = await withDormantTask();
  const other = "ExponentPushToken[yyyyyyyyyyyyyyyyyyyyyy]";
  await jt.call("POST", "/api/push/expo", { token: TOKEN });
  await jt.call("POST", "/api/push/expo", { token: other });
  expect((await jt.call("DELETE", "/api/push/expo", { token: other })).status).toBe(200);
  const push = fakeSender();
  push.gone.add(TOKEN);

  await runWeeklyExpoPush(env, SUNDAY_20, push.sender);
  await runWeeklyExpoPush(env, SUNDAY_20, push.sender);

  expect(push.sent).toEqual([[TOKEN]]);
});

it("Expo のトークンの形でなければ登録できない", async () => {
  const jt = jottoss("2026-12-15T01:00:00Z");
  expect((await jt.call("POST", "/api/push/expo", { token: "https://evil.example/" })).status).toBe(400);
  expect((await jt.call("POST", "/api/push/expo", {})).status).toBe(400);
});

it("Expo の通知サービスへ週次レビューを送り、消えた端末のトークンを返す", async () => {
  const requests: { url: string; body: any }[] = [];
  const fetcher = async (input: RequestInfo | URL, init?: RequestInit) => {
    requests.push({ url: String(input), body: JSON.parse(String(init?.body)) });
    return Response.json({
      data: [{ status: "ok", id: "1" }, { status: "error", message: "x", details: { error: "DeviceNotRegistered" } }],
    });
  };
  const other = "ExponentPushToken[yyyyyyyyyyyyyyyyyyyyyy]";

  const gone = await expoSender(fetcher)([TOKEN, other]);

  expect(gone).toEqual([other]);
  expect(requests).toHaveLength(1);
  expect(requests[0]!.url).toBe("https://exp.host/--/api/v2/push/send");
  expect(requests[0]!.body).toEqual([
    expect.objectContaining({ to: TOKEN, title: expect.any(String), body: expect.any(String), data: { url: "/review" } }),
    expect.objectContaining({ to: other }),
  ]);
});
