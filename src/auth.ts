import type { MiddlewareHandler } from "hono";
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";

// Cloudflare Access が Worker 全体の前にあり、通した要求に Cf-Access-Jwt-Assertion を付ける。
// ブラウザの本人にも Service Token の呼び出しにも付く。Service Token のJWTは sub が空で、
// common_name に Client ID が入る。誰を通すかは Access のポリシーが決め、Worker は
// そのJWTが自分のアプリ（AUD）に宛てて Access が署名したものかだけを確かめる。
// https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/

/** 発行者（https://<チームドメイン>）から、署名を確かめる公開鍵を引く関数。 */
export type AccessKeys = (issuer: string) => JWTVerifyGetKey;

const keySets = new Map<string, JWTVerifyGetKey>();

const remoteKeys: AccessKeys = (issuer) => {
  let keys = keySets.get(issuer);
  if (!keys) {
    keys = createRemoteJWKSet(new URL(`${issuer}/cdn-cgi/access/certs`));
    keySets.set(issuer, keys);
  }
  return keys;
};

/** AUTH_MODE=off のときだけ検証を省く。未設定やほかの値では検証する。 */
export function accessAuth(keysFor: AccessKeys = remoteKeys): MiddlewareHandler<{ Bindings: Env }> {
  return async (c, next) => {
    if (c.env.AUTH_MODE === "off") return next();
    const token = c.req.header("Cf-Access-Jwt-Assertion");
    const { ACCESS_TEAM_DOMAIN: team, ACCESS_AUD: audience } = c.env;
    if (token && team && audience) {
      const issuer = `https://${team}`;
      const verified = await jwtVerify(token, keysFor(issuer), { issuer, audience }).catch(() => null);
      if (verified) return next();
    }
    return c.json({ error: "Cloudflare Access の認証が必要である" }, 401);
  };
}
