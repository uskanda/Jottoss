import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import { expect, it } from "vitest";
import { jottoss } from "./helpers";

const FEED = "/api/feed/now";

it("今やるの読み取り専用の一覧は、今やると同じものを同じ順に、決めた項目だけで返す", async () => {
  const jt = jottoss("2026-12-15T01:00:00Z");
  await jt.add("先に入れた", { hard_due: "2026-12-20", memo: "外に出さないメモ" });
  jt.advanceSeconds(60);
  await jt.add("後に入れた", { soft_target: "2026-12-18" });
  await jt.add("まだ出さない", { show_from: "2026-12-25" });
  const done = (await jt.add("済んだ")).body.task;
  await jt.patch(done.id, { status: "done" });

  // url は、要求が来たホストで、そのタスクを直接開くリンクにする。
  const feed = await jt.call("GET", `https://jottoss.example${FEED}`);
  const shown = (await jt.list()).body.tasks as { id: string }[];

  expect(feed.status).toBe(200);
  expect(feed.body.generated_at).toBe("2026-12-15T01:01:00.000Z");
  expect(feed.body.items).toEqual([
    { id: shown[0]?.id, title: "後に入れた", hard_due: null, soft_target: "2026-12-18", url: `https://jottoss.example/?task=${shown[0]?.id}` },
    { id: shown[1]?.id, title: "先に入れた", hard_due: "2026-12-20", soft_target: null, url: `https://jottoss.example/?task=${shown[1]?.id}` },
  ]);
  expect(Object.keys(feed.body).sort()).toEqual(["generated_at", "items"]);
});

it("今やるの読み取り専用の一覧は、読むことしかできない", async () => {
  const jt = jottoss("2026-12-15T01:00:00Z");
  for (const method of ["POST", "PATCH", "PUT", "DELETE"]) {
    expect((await jt.call(method, FEED, {})).status).toBe(404);
  }
});

it("読み取り専用のAUDのJWTは、今やるの一覧だけを通り、ほかのAPIとMCPでは拒まれる", async () => {
  const issuer = "https://example.cloudflareaccess.com";
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const keys = createLocalJWKSet({ keys: [{ ...(await exportJWK(publicKey)), kid: "k1", alg: "RS256" }] });
  const sign = (aud: string) =>
    new SignJWT({ type: "app", common_name: "client-id.access", sub: "" })
      .setProtectedHeader({ alg: "RS256", kid: "k1" })
      .setIssuer(issuer)
      .setAudience([aud])
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(privateKey);
  const access = { AUTH_MODE: "access", ACCESS_TEAM_DOMAIN: "example.cloudflareaccess.com", ACCESS_AUD: "main-aud" };
  const jt = jottoss("2026-12-15T01:00:00Z", { env: { ...access, FEED_ACCESS_AUD: "feed-aud" }, accessKeys: () => keys });
  const status = async (method: string, path: string, aud: string | null) =>
    (await jt.call(method, path, method === "GET" ? undefined : {}, aud ? { "Cf-Access-Jwt-Assertion": await sign(aud) } : {})).status;

  expect(await status("GET", FEED, "feed-aud")).toBe(200);
  // 本体のAUDは、もともと全部を読めるので、ここも通す。
  expect(await status("GET", FEED, "main-aud")).toBe(200);
  expect(await status("GET", FEED, "another-app")).toBe(401);
  expect(await status("GET", FEED, null)).toBe(401);

  expect(await status("GET", "/api/tasks", "feed-aud")).toBe(401);
  expect(await status("POST", "/api/tasks", "feed-aud")).toBe(401);
  expect(await status("GET", "/api/memos", "feed-aud")).toBe(401);
  expect(await status("GET", "/api/export", "feed-aud")).toBe(401);
  expect(await status("POST", "/mcp", "feed-aud")).toBe(401);
  // パスの書き方を変えても、ほかのAPIには届かない。
  expect(await status("GET", "/api/feed/now/../../tasks", "feed-aud")).toBe(401);
  expect(await status("GET", "/api/feed/now/", "feed-aud")).not.toBe(200);
  expect(await status("GET", "/api/feed", "feed-aud")).toBe(401);

  // 読み取り専用のAUDを設定していなければ、空のAUDのJWTでも通さない。
  const unset = jottoss("2026-12-15T01:00:00Z", { env: { ...access, FEED_ACCESS_AUD: "" }, accessKeys: () => keys });
  const empty = await unset.call("GET", FEED, undefined, { "Cf-Access-Jwt-Assertion": await sign("") });
  expect(empty.status).toBe(401);
  expect((await unset.call("GET", FEED, undefined, { "Cf-Access-Jwt-Assertion": await sign("feed-aud") })).status).toBe(401);
});
