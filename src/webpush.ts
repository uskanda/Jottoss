import type { Pusher } from "./notify";

// Web Push を、ライブラリを使わずに送る。本文は付けない。
// 本文が無ければ暗号化（RFC 8291）が要らず、VAPID の署名（RFC 8292）だけで済む。
// 通知の文言は Service Worker（web/public/sw.js）が持つ。

const TTL_SECONDS = 24 * 60 * 60;
const JWT_LIFETIME_SECONDS = 12 * 60 * 60;

const encodeBytes = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const encodeJson = (value: unknown) => encodeBytes(new TextEncoder().encode(JSON.stringify(value)));
const decodeBytes = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

/** VAPID_KEY（P-256 の秘密鍵の JWK）から、ブラウザに渡す公開鍵（非圧縮形式の base64url）を作る。 */
export function vapidPublicKey(jwkText: string): string {
  const { x, y } = JSON.parse(jwkText) as JsonWebKey;
  if (!x || !y) throw new Error("VAPID_KEY に x と y が無い");
  return encodeBytes(new Uint8Array([4, ...decodeBytes(x), ...decodeBytes(y)]));
}

/**
 * subject は VAPID の連絡先（https の URL か mailto:）。
 * 届け先が 404 か 410 を返したら、購読が消えているので "gone" を返す。
 */
export function webPusher(
  jwkText: string,
  subject: string,
  fetcher: typeof fetch = fetch,
  now: () => Date = () => new Date(),
): Pusher {
  const publicKey = vapidPublicKey(jwkText);
  const { key_ops: _ops, ext: _ext, ...jwk } = JSON.parse(jwkText) as JsonWebKey;
  const privateKey = crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);

  async function token(audience: string): Promise<string> {
    const exp = Math.floor(now().getTime() / 1000) + JWT_LIFETIME_SECONDS;
    const unsigned = `${encodeJson({ typ: "JWT", alg: "ES256" })}.${encodeJson({ aud: audience, exp, sub: subject })}`;
    const signature = await crypto.subtle.sign(
      { name: "ECDSA", hash: "SHA-256" },
      await privateKey,
      new TextEncoder().encode(unsigned),
    );
    return `${unsigned}.${encodeBytes(new Uint8Array(signature))}`;
  }

  return async ({ endpoint }) => {
    const res = await fetcher(endpoint, {
      method: "POST",
      headers: {
        authorization: `vapid t=${await token(new URL(endpoint).origin)}, k=${publicKey}`,
        TTL: String(TTL_SECONDS),
        urgency: "normal",
      },
    });
    if (res.status === 404 || res.status === 410) return "gone";
    if (!res.ok) throw new Error(`プッシュを送れない: ${res.status} ${await res.text()}`);
    return "sent";
  };
}
