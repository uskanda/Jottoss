import { expect, it } from "vitest";
import { webPusher } from "../src/webpush";

const b64url = {
  decode: (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0)),
  text: (s: string) => new TextDecoder().decode(b64url.decode(s)),
};

async function newKey() {
  const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
  return { pair, jwk: JSON.stringify(await crypto.subtle.exportKey("jwk", pair.privateKey)) };
}

function fakeFetch(status: number) {
  const sent: { url: string; init: RequestInit }[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    sent.push({ url: String(input), init: init ?? {} });
    return new Response("", { status });
  };
  return { sent, fetcher };
}

const endpoint = "https://fcm.googleapis.com/fcm/send/abc123";

it("本文の無いプッシュを、VAPID で署名して送る", async () => {
  const { pair, jwk } = await newKey();
  const push = fakeFetch(201);
  const now = new Date("2026-12-20T11:00:00Z");

  const result = await webPusher(jwk, "https://jottoss.uskan.dev", push.fetcher, () => now)({ endpoint });

  expect(result).toBe("sent");
  const [{ url, init }] = push.sent as [{ url: string; init: RequestInit }];
  expect(url).toBe(endpoint);
  expect(init.method).toBe("POST");
  const headers = new Headers(init.headers);
  expect(headers.get("TTL")).toBe("86400");
  const [, token, key] = headers.get("authorization")!.match(/^vapid t=([^,]+), k=(.+)$/)!;
  const raw = new Uint8Array((await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer);
  expect(b64url.decode(key!)).toEqual(raw);

  const [head, claims, signature] = token!.split(".");
  expect(JSON.parse(b64url.text(head!))).toEqual({ typ: "JWT", alg: "ES256" });
  expect(JSON.parse(b64url.text(claims!))).toEqual({
    aud: "https://fcm.googleapis.com",
    exp: now.getTime() / 1000 + 12 * 60 * 60,
    sub: "https://jottoss.uskan.dev",
  });
  const valid = await crypto.subtle.verify(
    { name: "ECDSA", hash: "SHA-256" },
    pair.publicKey,
    b64url.decode(signature!),
    new TextEncoder().encode(`${head}.${claims}`),
  );
  expect(valid).toBe(true);
});

it("届け先が 404 か 410 を返したら gone、ほかの失敗は例外にする", async () => {
  const { jwk } = await newKey();

  expect(await webPusher(jwk, "https://jottoss.uskan.dev", fakeFetch(410).fetcher)({ endpoint })).toBe("gone");
  expect(await webPusher(jwk, "https://jottoss.uskan.dev", fakeFetch(404).fetcher)({ endpoint })).toBe("gone");
  await expect(webPusher(jwk, "https://jottoss.uskan.dev", fakeFetch(500).fetcher)({ endpoint })).rejects.toThrow(/500/);
});
