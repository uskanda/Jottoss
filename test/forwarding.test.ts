import { env } from "cloudflare:workers";
import { expect, it } from "vitest";
import { matches, parseForwarding, route, type Forwarder, type ForwardingConfig } from "../src/forwarding";
import { deviceMemo, memoApp } from "./memo-helpers";

// サーバーのメモの転送。docs/forwarding.md。

type Sent = { url: string; body: any; headers: Headers };

function fakeForwarder(config: ForwardingConfig, answer: (sent: Sent) => number = () => 200) {
  const sent: Sent[] = [];
  const forwarder: Forwarder = {
    config,
    fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
      const one = { url: String(input), body: JSON.parse(String(init?.body)), headers: new Headers(init?.headers) };
      sent.push(one);
      return new Response("{}", { status: answer(one) });
    }) as typeof fetch,
  };
  return { forwarder, sent };
}

const HOOK: ForwardingConfig = {
  destinations: [
    { name: "hook", type: "webhook", url: "https://hook.example.com/in", headers: { authorization: "Bearer x" } },
    { name: "todo", type: "todoist", token: "t", projectId: "p1" },
  ],
  rules: [
    { name: "読む", destination: "hook", when: { tags: ["読む"] } },
    { name: "共有した記事", destination: "hook", when: { entryPoints: ["SHARE"], urlDomains: ["example.com"] }, continue: true },
    { name: "買い物", destination: "todo", when: { keywords: ["買う"] } },
  ],
};

/** 転送の印を、今あるメモの後ろに置く。設定を入れた直後と同じ状態にする。 */
async function turnOn(jt: ReturnType<typeof memoApp>) {
  await jt.call("POST", "/api/sync", { cursor: 0, changes: [] });
  await jt.settle();
}

it("設定を入れる前からあるメモは送らず、後から記録したメモを規則どおりに送る", async () => {
  const { forwarder, sent } = fakeForwarder(HOOK);
  const jt = memoApp("2026-12-25T01:00:00Z", { forwarder });
  await jt.record("old", "前からある 牛乳を買う");
  await jt.settle();
  expect(sent).toEqual([]);

  await jt.record("m1", "牛乳を買う\nいつもの店で");
  await jt.settle();

  expect(sent).toHaveLength(1);
  expect(sent[0]!.url).toBe("https://api.todoist.com/api/v1/tasks");
  expect(sent[0]!.body).toMatchObject({ content: "牛乳を買う", project_id: "p1" });
  const memo = (await jt.call("GET", "/api/memos/m1")).body.memo;
  expect(memo.deliveries).toMatchObject([{ destinationName: "todo", status: "SENT", sentAt: jt.nowMs() }]);
  // 送ったメモの本文は直せない（以前の端末の転送と同じ）。アーカイブはできる。
  expect((await jt.edit("m1", "直す")).status).toBe(409);
  await jt.settle();
});

it("タグを付けたときに規則に合えば送り、同じ転送先には二度送らない", async () => {
  const { forwarder, sent } = fakeForwarder(HOOK);
  const jt = memoApp("2026-12-25T01:00:00Z", { forwarder });
  await turnOn(jt);
  await jt.record("m1", "あとで読む https://news.example.com/a");
  await jt.settle();
  expect(sent).toEqual([]);

  await jt.call("PATCH", "/api/memos/m1", { tags: ["読む"] });
  await jt.settle();
  expect(sent).toHaveLength(1);
  expect(sent[0]!.url).toBe("https://hook.example.com/in");
  expect(sent[0]!.headers.get("authorization")).toBe("Bearer x");
  expect(sent[0]!.headers.get("idempotency-key")).toBeTruthy();
  expect(sent[0]!.body).toMatchObject({ id: "m1", urls: ["https://news.example.com/a"], tags: ["読む"], attachments: [] });

  await jt.call("PATCH", "/api/memos/m1", { tags: ["読む", "仕事"] });
  await jt.call("PATCH", "/api/memos/m1", { archived: true });
  await jt.settle();
  expect(sent).toHaveLength(1);
});

it("Webhook には添付の実体を base64 で載せる", async () => {
  const { forwarder, sent } = fakeForwarder(HOOK);
  const jt = memoApp("2026-12-25T01:00:00Z", { forwarder });
  await turnOn(jt);
  expect(await jt.upload("a1", "m1", "png!", "image/png", "shot.png")).toBe(200);
  await jt.record("m1", "スクショ https://example.com/x", { entryPoint: "SHARE" });
  await jt.settle();

  expect(sent).toHaveLength(1);
  expect(sent[0]!.body.attachments).toEqual([{ fileName: "shot.png", mimeType: "image/png", contentBase64: btoa("png!") }]);
});

it("一時的な失敗は間を空けて送り直し、6回目で失敗にする。断られたらすぐ失敗にする", async () => {
  let status = 503;
  const { forwarder, sent } = fakeForwarder(HOOK, () => status);
  const jt = memoApp("2026-12-25T01:00:00Z", { forwarder });
  await turnOn(jt);
  await jt.record("m1", "卵を買う");
  await jt.settle();
  expect(sent).toHaveLength(1);
  const pending = (await jt.call("GET", "/api/memos/m1")).body.memo.deliveries[0];
  expect(pending).toMatchObject({ status: "PENDING", lastError: "HTTP 503" });

  // 間を空けるまでは送らない。
  await jt.call("PATCH", "/api/memos/m1", { archived: true });
  await jt.settle();
  expect(sent).toHaveLength(1);

  for (let i = 0; i < 5; i++) {
    jt.advanceDays(1);
    await jt.call("PATCH", "/api/memos/m1", { archived: i % 2 === 0 ? false : true });
    await jt.settle();
  }
  expect(sent).toHaveLength(6);
  expect((await jt.call("GET", "/api/memos/m1")).body.memo.deliveries[0]).toMatchObject({ status: "FAILED", lastError: "HTTP 503" });

  status = 400;
  await jt.record("m2", "パンを買う");
  await jt.settle();
  expect((await jt.call("GET", "/api/memos/m2")).body.memo.deliveries[0]).toMatchObject({
    status: "FAILED",
    lastError: expect.stringContaining("HTTP 400"),
  });
});

it("古い端末の同期は、サーバーの転送の記録を消さない", async () => {
  const { forwarder } = fakeForwarder(HOOK);
  const jt = memoApp("2026-12-25T01:00:00Z", { forwarder });
  await turnOn(jt);
  const at = jt.nowMs();
  await jt.sync(0, [deviceMemo("m1", { body: "牛乳を買う", createdAt: at, updatedAt: at })]);
  await jt.settle();
  expect((await jt.call("GET", "/api/memos/m1")).body.memo.deliveries).toMatchObject([{ destinationName: "todo", status: "SENT" }]);

  await jt.sync(0, [deviceMemo("m1", { body: "牛乳を買う", createdAt: at, updatedAt: at + 1, deliveries: [] })]);
  await jt.settle();
  expect((await jt.call("GET", "/api/memos/m1")).body.memo.deliveries).toMatchObject([{ destinationName: "todo", status: "SENT" }]);
});

it("更新した端末が前の版のメモを送り直しても、前に送ったメモを送り直さず、端末の送信の記録も残す", async () => {
  const { forwarder, sent } = fakeForwarder(HOOK);
  const jt = memoApp("2026-12-25T01:00:00Z", { forwarder });
  const delivery = { id: "d1", destinationName: "ノート", status: "SENT", lastError: null, sentAt: 900 };
  await jt.sync(0, [deviceMemo("m1", { body: "牛乳を買う", deliveries: [delivery] })]);
  await turnOn(jt);

  // 今の端末は送信を持たないので、送信の無いメモとして送り直す。
  await jt.sync(0, [deviceMemo("m1", { body: "牛乳を買う 2本", updatedAt: 2000 })]);
  await jt.sync(0, [deviceMemo("m2", { body: "パンを買う", updatedAt: 2000 })]);
  await jt.settle();

  expect(sent).toEqual([]);
  expect((await jt.call("GET", "/api/memos/m1")).body.memo.deliveries).toMatchObject([{ destinationName: "ノート", status: "SENT" }]);
});

it("サーバーの送信待ちはメモを止めず、送るときのメモを送る", async () => {
  const { forwarder, sent } = fakeForwarder(HOOK, () => 500);
  const jt = memoApp("2026-12-25T01:00:00Z", { forwarder });
  await turnOn(jt);
  await jt.record("m1", "牛乳を買う");
  await jt.settle();
  expect((await jt.call("GET", "/api/memos/m1")).body.memo.deliveries).toMatchObject([{ status: "PENDING", origin: "SERVER" }]);

  expect((await jt.edit("m1", "牛乳を2本買う")).status).toBe(200);
  await jt.settle();
  jt.advanceSeconds(5 * 60);
  await jt.edit("m1", "牛乳を3本買う");
  await jt.settle();
  expect(sent.at(-1)!.body).toMatchObject({ content: "牛乳を3本買う" });
});

it("設定が無ければ何もしない", async () => {
  const jt = memoApp("2026-12-25T01:00:00Z");
  await jt.record("m1", "牛乳を買う");
  await jt.settle();
  expect((await jt.call("GET", "/api/memos/m1")).body.memo.deliveries).toEqual([]);
  expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM memo_counter WHERE name = 'forwarded_rev'").first("n")).toBe(0);
});

it("規則の条件は、書いた項目がすべて合い、項目の中はどれか1つに合えばよい", () => {
  const memo = {
    id: "m",
    body: "見る https://www.youtube.com/watch?v=1",
    createdAt: 0,
    updatedAt: 0,
    entryPoint: "SHARE",
    sourceApp: "com.google.android.youtube",
    evaluated: false,
    archivedAt: null,
    deletedAt: null,
    attachments: [],
    deliveries: [],
    tags: ["動画"],
  };
  expect(matches({ urlDomains: ["youtube.com"], entryPoints: ["SHARE", "WIDGET"] }, memo)).toBe(true);
  expect(matches({ urlDomains: ["youtube.com"], tags: ["仕事"] }, memo)).toBe(false);
  expect(matches({ kinds: ["text"], sourceApps: ["com.google.android.youtube"] }, memo)).toBe(true);
  expect(matches({}, memo)).toBe(false);
  expect(route(HOOK, { ...memo, tags: ["読む"], body: "牛乳を買う" })).toEqual(["hook"]);
  expect(route(HOOK, { ...memo, body: "https://example.com/ 牛乳を買う" })).toEqual(["hook", "todo"]);
});

it("設定の形が違えば読まない", () => {
  expect(parseForwarding(undefined)).toBeNull();
  expect(() => parseForwarding("{}")).toThrow("destinations と rules が要る");
  expect(() => parseForwarding(JSON.stringify({ destinations: [], rules: [{ name: "r", destination: "x", when: {} }] }))).toThrow("転送先が無い");
  expect(() => parseForwarding(JSON.stringify({ destinations: [{ name: "n", type: "notion", token: "t" }], rules: [] }))).toThrow("target");
  expect(parseForwarding(JSON.stringify(HOOK))).toEqual(HOOK);
});
