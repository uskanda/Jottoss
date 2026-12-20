#!/usr/bin/env node
// 週次レビューの通知に使う VAPID の鍵を作り、本番の Worker の Secret（VAPID_KEY）に置く。本人の手元で1回だけ動かす。
// 鍵を作り直すと、登録済みの端末には届かなくなる。PWA のレビュー画面から登録し直す。
//
// 使い方: node cli/push-setup.ts
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const WRANGLER = fileURLToPath(new URL("../node_modules/.bin/wrangler", import.meta.url));

const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const jwk = JSON.stringify(await crypto.subtle.exportKey("jwk", pair.privateKey));

console.log("本番の Worker に VAPID_KEY を置きます（wrangler にログインしている必要があります）。");
await new Promise<void>((resolve, reject) => {
  const child = spawn(WRANGLER, ["secret", "put", "VAPID_KEY"], { stdio: ["pipe", "inherit", "inherit"] });
  child.on("error", reject);
  child.on("exit", (code) => (code === 0 ? resolve() : reject(new Error("wrangler secret put VAPID_KEY が失敗した"))));
  child.stdin.end(jwk);
});
console.log("設定しました。PWA のレビュー画面で「日曜20時に通知を受け取る」を押すと、その端末に届きます。");
