#!/usr/bin/env node
// Googleカレンダー連携の初回設定。本人の手元で1回だけ動かす。
// 1. ブラウザで Google の同意画面を開き、リフレッシュトークンを受け取る（ループバックで受ける）。
// 2. Jottoss 専用のカレンダーを作る（--calendar で既存の id を渡せば作らない）。
// 3. 4つの値を wrangler secret put で本番の Worker の Secret に置く。値は画面に出さない。
//
// 使い方: node cli/google-setup.ts [--calendar <カレンダーID>]
// Client ID と Client Secret は、環境変数 GOOGLE_CLIENT_ID と GOOGLE_CLIENT_SECRET か、聞かれたときに入れる。
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline/promises";

// このアプリが作ったカレンダーとその予定にだけ触れる、いちばん狭いスコープ。
const SCOPE = "https://www.googleapis.com/auth/calendar.app.created";
const WRANGLER = fileURLToPath(new URL("../node_modules/.bin/wrangler", import.meta.url));

async function ask(question: string, fromEnv: string | undefined): Promise<string> {
  if (fromEnv) return fromEnv;
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = (await rl.question(question)).trim();
    if (!answer) throw new Error(`${question.trim()} が空である`);
    return answer;
  } finally {
    rl.close();
  }
}

/** ループバックで待ち受け、同意の後に Google が戻す code を受け取る。 */
async function authorize(clientId: string): Promise<{ code: string; redirectUri: string }> {
  const state = randomBytes(16).toString("hex");
  let redirectUri = "";
  const code = await new Promise<string>((resolve, reject) => {
    const server = createServer((req, res) => {
      const url = new URL(req.url ?? "/", redirectUri);
      const got = url.searchParams.get("code");
      if (url.searchParams.get("state") !== state || !got) {
        res.writeHead(400, { "content-type": "text/plain; charset=utf-8" }).end("Jottoss: 同意を受け取れませんでした。");
        if (url.searchParams.has("error")) {
          server.close();
          reject(new Error(`Google が同意を返さなかった: ${url.searchParams.get("error")}`));
        }
        return;
      }
      res.writeHead(200, { "content-type": "text/plain; charset=utf-8" }).end("Jottoss: 受け取りました。端末に戻ってください。");
      server.close();
      resolve(got);
    });
    server.listen(0, "127.0.0.1", () => {
      redirectUri = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      const auth = new URL("https://accounts.google.com/o/oauth2/v2/auth");
      auth.search = new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirectUri,
        response_type: "code",
        scope: SCOPE,
        access_type: "offline",
        prompt: "consent", // リフレッシュトークンを必ず受け取る
        state,
      }).toString();
      console.log(`\n次の URL をブラウザで開き、Jottoss に使う Google アカウントで許可してください。\n\n${auth}\n`);
    });
  });
  return { code, redirectUri };
}

async function postJson<T>(url: string, init: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) throw new Error(`${url} が失敗した: ${res.status} ${await res.text()}`);
  return (await res.json()) as T;
}

function putSecret(name: string, value: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(WRANGLER, ["secret", "put", name], { stdio: ["pipe", "inherit", "inherit"] });
    child.on("error", reject);
    child.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`wrangler secret put ${name} が失敗した`))));
    child.stdin.end(value);
  });
}

async function main(argv: string[]) {
  const at = argv.indexOf("--calendar");
  const givenCalendar = at >= 0 ? argv[at + 1] : undefined;
  const clientId = await ask("OAuth クライアントの Client ID: ", process.env.GOOGLE_CLIENT_ID);
  const clientSecret = await ask("OAuth クライアントの Client Secret: ", process.env.GOOGLE_CLIENT_SECRET);

  const { code, redirectUri } = await authorize(clientId);
  const tokens = await postJson<{ access_token: string; refresh_token?: string }>("https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      grant_type: "authorization_code",
    }),
  });
  if (!tokens.refresh_token) throw new Error("リフレッシュトークンが返らなかった。Google アカウントの設定で Jottoss の許可を外してからやり直す");

  let calendarId = givenCalendar;
  if (!calendarId) {
    const created = await postJson<{ id: string }>("https://www.googleapis.com/calendar/v3/calendars", {
      method: "POST",
      headers: { authorization: `Bearer ${tokens.access_token}`, "content-type": "application/json" },
      body: JSON.stringify({ summary: "Jottoss", description: "Jottoss のハード期限", timeZone: "Asia/Tokyo" }),
    });
    calendarId = created.id;
    console.log(`専用カレンダー「Jottoss」を作った: ${calendarId}`);
  }

  console.log("\n本番の Worker に Secret を置きます（wrangler にログインしている必要があります）。");
  await putSecret("GOOGLE_CLIENT_ID", clientId);
  await putSecret("GOOGLE_CLIENT_SECRET", clientSecret);
  await putSecret("GOOGLE_REFRESH_TOKEN", tokens.refresh_token);
  await putSecret("GOOGLE_CALENDAR_ID", calendarId);
  console.log("\n設定しました。make deploy の後に jt calendar sync で、今あるハード期限をカレンダーに載せます。");
}

main(process.argv.slice(2)).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
