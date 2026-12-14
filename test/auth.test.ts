import { expect, it } from "vitest";
import { jottoss } from "./helpers";

it("Access のトークンが無いAPI呼び出しは拒否する", async () => {
  const access = { AUTH_MODE: "access", ACCESS_TEAM_DOMAIN: "example.cloudflareaccess.com", ACCESS_AUD: "test-aud" };
  const jt = jottoss("2026-12-15T01:00:00Z", { env: access });

  expect((await jt.list()).status).toBe(401);
  expect((await jt.call("GET", "/api/tasks", undefined, { "Cf-Access-Jwt-Assertion": "not-a-jwt" })).status).toBe(401);

  const unset = jottoss("2026-12-15T01:00:00Z", { env: { AUTH_MODE: undefined } }); // 設定し忘れても開けない
  expect((await unset.add("入らない")).status).toBe(401);
});
