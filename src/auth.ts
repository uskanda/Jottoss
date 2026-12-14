import type { MiddlewareHandler } from "hono";
import { createRemoteJWKSet, jwtVerify } from "jose";

// 仮の実装である。Service Token の動作を確かめた後に見直す。
// 前提: Cloudflare Access が Worker 全体の前にあり、ブラウザにも Service Token の呼び出しにも
// Cf-Access-Jwt-Assertion を付ける。Worker はその JWT を Access の公開鍵で検証する。

const keySets = new Map<string, ReturnType<typeof createRemoteJWKSet>>();

function keysFor(issuer: string) {
  let keys = keySets.get(issuer);
  if (!keys) {
    keys = createRemoteJWKSet(new URL(`${issuer}/cdn-cgi/access/certs`));
    keySets.set(issuer, keys);
  }
  return keys;
}

/** AUTH_MODE=off のときだけ検証を省く。未設定やほかの値では検証する。 */
export const accessAuth: MiddlewareHandler<{ Bindings: Env }> = async (c, next) => {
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
