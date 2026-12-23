// jt の接続先の読み方の受け入れテスト。`node --test cli/` で動かす（Workers のテストとは別）。
import assert from "node:assert/strict";
import { test } from "node:test";
import { type ConfigDeps, ConfigError, loadConfig } from "./config.ts";

const HOME = "/home/me";
const DEFAULT_FILE = `${HOME}/.config/jottoss/config.json`;
const ENV_FILE = `${HOME}/.config/jottoss/env`;

type OpCall = string[];

function deps(options: {
  env?: Record<string, string>;
  files?: Record<string, string>;
  op?: (args: string[]) => { ok: true; stdout: string } | { ok: false; message: string };
}): ConfigDeps & { opCalls: OpCall[] } {
  const opCalls: OpCall[] = [];
  return {
    opCalls,
    env: options.env ?? {},
    home: HOME,
    readFile: async (path) => options.files?.[path] ?? null,
    op: async (args) => {
      opCalls.push(args);
      if (!options.op) return { ok: false, message: "op が無い" };
      return options.op(args);
    },
  };
}

const opItem = JSON.stringify([
  { label: "JOTTOSS_URL", value: "https://jottoss.example" },
  { label: "JOTTOSS_CLIENT_ID", value: "id-from-op" },
  { label: "JOTTOSS_CLIENT_SECRET", value: "secret-from-op" },
]);

test("設定ファイルが無ければ、1Password の保管庫 aimac の項目 jottoss を1回だけ読む", async () => {
  const d = deps({ op: () => ({ ok: true, stdout: opItem }) });
  const config = await loadConfig(d);
  assert.deepEqual(config, { url: "https://jottoss.example", clientId: "id-from-op", clientSecret: "secret-from-op" });
  assert.equal(d.opCalls.length, 1);
  const args = d.opCalls[0]!;
  assert.deepEqual(args.slice(0, 4), ["item", "get", "jottoss", "--vault"]);
  assert.ok(args.includes("aimac"));
  assert.ok(args.includes("--reveal"));
});

test("環境変数 JOTTOSS_URL があれば、それを使い 1Password もファイルも見ない", async () => {
  const d = deps({
    env: { JOTTOSS_URL: "https://env.example", JOTTOSS_CLIENT_ID: "eid", JOTTOSS_CLIENT_SECRET: "esecret" },
    files: { [DEFAULT_FILE]: JSON.stringify({ url: "https://file.example" }) },
  });
  assert.deepEqual(await loadConfig(d), { url: "https://env.example", clientId: "eid", clientSecret: "esecret" });
  assert.equal(d.opCalls.length, 0);
});

test("ローカル開発の url だけの設定ファイルは今までどおり使え、1Password を見ない", async () => {
  const d = deps({ files: { [DEFAULT_FILE]: JSON.stringify({ url: "http://localhost:8787" }) } });
  assert.deepEqual(await loadConfig(d), { url: "http://localhost:8787" });
  assert.equal(d.opCalls.length, 0);
});

test("JOTTOSS_CONFIG で指したファイルが読めなければ、1Password に回らず失敗する", async () => {
  const d = deps({ env: { JOTTOSS_CONFIG: "/nowhere.json" }, op: () => ({ ok: true, stdout: opItem }) });
  await assert.rejects(loadConfig(d), (e) => e instanceof ConfigError && e.message.includes("/nowhere.json"));
  assert.equal(d.opCalls.length, 0);
});

test("1Password から読めなければ、秘密の値を出さずに理由と直し方を伝える", async () => {
  const d = deps({ op: () => ({ ok: false, message: "authorization timeout" }) });
  await assert.rejects(
    loadConfig(d),
    (e) => e instanceof ConfigError && e.message.includes("authorization timeout") && e.message.includes("JOTTOSS_URL"),
  );
});

test("項目に JOTTOSS_URL が無ければ失敗する", async () => {
  const d = deps({ op: () => ({ ok: true, stdout: JSON.stringify([{ label: "JOTTOSS_URL", value: "" }]) }) });
  await assert.rejects(loadConfig(d), (e) => e instanceof ConfigError && e.message.includes("JOTTOSS_URL"));
});

test("mac-server の deploy が書く env ファイルがあれば、それを使い 1Password を見ない", async () => {
  const d = deps({
    files: {
      [ENV_FILE]: "# deploy が書く\nJOTTOSS_URL=https://envfile.example\nJOTTOSS_CLIENT_ID=fid\nJOTTOSS_CLIENT_SECRET=fsecret\n",
    },
    op: () => ({ ok: true, stdout: opItem }),
  });
  assert.deepEqual(await loadConfig(d), { url: "https://envfile.example", clientId: "fid", clientSecret: "fsecret" });
  assert.equal(d.opCalls.length, 0);
});

test("url だけの config.json は env ファイルより先に使う（ローカル開発に向けるため）", async () => {
  const d = deps({
    files: { [DEFAULT_FILE]: JSON.stringify({ url: "http://localhost:8787" }), [ENV_FILE]: "JOTTOSS_URL=https://envfile.example\n" },
  });
  assert.deepEqual(await loadConfig(d), { url: "http://localhost:8787" });
});

test("env ファイルに JOTTOSS_URL が無ければ失敗し、1Password に回らない", async () => {
  const d = deps({ files: { [ENV_FILE]: "JOTTOSS_CLIENT_ID=fid\n" }, op: () => ({ ok: true, stdout: opItem }) });
  await assert.rejects(loadConfig(d), (e) => e instanceof ConfigError && e.message.includes(ENV_FILE));
  assert.equal(d.opCalls.length, 0);
});
