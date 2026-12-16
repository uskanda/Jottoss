import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type JWTPayload } from "jose";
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

it("Access が署名したJWTなら、本人のものも Service Token のものも通す", async () => {
  const issuer = "https://example.cloudflareaccess.com";
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const other = await generateKeyPair("RS256");
  const keys = createLocalJWKSet({ keys: [{ ...(await exportJWK(publicKey)), kid: "k1", alg: "RS256" }] });
  const sign = (claims: JWTPayload, options: { key?: CryptoKey; iss?: string; aud?: string[]; exp?: string } = {}) =>
    new SignJWT({ type: "app", ...claims })
      .setProtectedHeader({ alg: "RS256", kid: "k1" })
      .setIssuer(options.iss ?? issuer)
      .setAudience(options.aud ?? ["test-aud"])
      .setIssuedAt()
      .setExpirationTime(options.exp ?? "5m")
      .sign(options.key ?? privateKey);

  const access = { AUTH_MODE: "access", ACCESS_TEAM_DOMAIN: "example.cloudflareaccess.com", ACCESS_AUD: "test-aud" };
  const jt = jottoss("2026-12-15T01:00:00Z", { env: access, accessKeys: () => keys });
  const get = async (token: string) => (await jt.call("GET", "/api/tasks", undefined, { "Cf-Access-Jwt-Assertion": token })).status;

  // Access のドキュメントにある2種類のJWT。Service Token のものは sub が空で、common_name に Client ID が入る。
  expect(await get(await sign({ email: "owner@example.com", sub: "user-id" }))).toBe(200);
  expect(await get(await sign({ common_name: "client-id.access", sub: "" }))).toBe(200);

  expect(await get(await sign({ sub: "user-id" }, { aud: ["another-app"] }))).toBe(401);
  expect(await get(await sign({ sub: "user-id" }, { iss: "https://evil.cloudflareaccess.com" }))).toBe(401);
  expect(await get(await sign({ sub: "user-id" }, { exp: "-1m" }))).toBe(401);
  expect(await get(await sign({ sub: "user-id" }, { key: other.privateKey }))).toBe(401);
});
