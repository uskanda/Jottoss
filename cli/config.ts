// jt の接続先（URL と Cloudflare Access の Service Token）を読む。
// 秘密の正は 1Password の保管庫 aimac の項目 jottoss で、mac-server の定期実行と同じ項目・欄名を使う。
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

export type Config = { url: string; clientId?: string; clientSecret?: string };

export type OpResult = { ok: true; stdout: string } | { ok: false; message: string };

export type ConfigDeps = {
  env: Record<string, string | undefined>;
  home: string;
  /** ファイルが無ければ null を返す。 */
  readFile: (path: string) => Promise<string | null>;
  op: (args: string[]) => Promise<OpResult>;
};

export class ConfigError extends Error {}

export const OP_VAULT = "aimac";
export const OP_ITEM = "jottoss";
const FIELDS = ["JOTTOSS_URL", "JOTTOSS_CLIENT_ID", "JOTTOSS_CLIENT_SECRET"] as const;

/**
 * 読む順:
 * 1. 環境変数 JOTTOSS_URL（と JOTTOSS_CLIENT_ID、JOTTOSS_CLIENT_SECRET）。`op run` や mac-server の env ファイル向け。
 * 2. JOTTOSS_CONFIG で指したファイル。読めなければ失敗する。
 * 3. ~/.config/jottoss/config.json があれば、それ。ローカルの wrangler dev に向ける url だけの設定に使う。
 * 4. ~/.config/jottoss/env があれば、それ。mac-server の deploy が 1Password から書く（KEY=VALUE）。
 * 5. 1Password（`op item get jottoss --vault aimac`）。1回の呼び出しで3つの欄を読む。
 *    mac-server の無いマシン向け。解錠の確認が要るので、自動実行では止まりうる。
 */
export async function loadConfig(deps: ConfigDeps): Promise<Config> {
  const { env } = deps;
  if (env.JOTTOSS_URL) {
    return withSecrets(env.JOTTOSS_URL, env.JOTTOSS_CLIENT_ID, env.JOTTOSS_CLIENT_SECRET);
  }
  if (env.JOTTOSS_CONFIG) {
    const text = await deps.readFile(env.JOTTOSS_CONFIG);
    if (text === null) throw new ConfigError(`設定ファイルを読めない: ${env.JOTTOSS_CONFIG}`);
    return parseFile(env.JOTTOSS_CONFIG, text);
  }
  const defaultPath = join(deps.home, ".config", "jottoss", "config.json");
  const text = await deps.readFile(defaultPath);
  if (text !== null) return parseFile(defaultPath, text);
  const envPath = join(deps.home, ".config", "jottoss", "env");
  const envText = await deps.readFile(envPath);
  if (envText !== null) return parseEnvFile(envPath, envText);
  return fromOnePassword(deps);
}

function withSecrets(url: string, clientId: string | undefined, clientSecret: string | undefined): Config {
  const config: Config = { url };
  if (clientId) config.clientId = clientId;
  if (clientSecret) config.clientSecret = clientSecret;
  return config;
}

function parseFile(path: string, text: string): Config {
  let config: unknown;
  try {
    config = JSON.parse(text);
  } catch {
    throw new ConfigError(`設定ファイルが JSON でない: ${path}`);
  }
  if (typeof config !== "object" || config === null || typeof (config as Config).url !== "string") {
    throw new ConfigError(`設定ファイルに url が無い: ${path}`);
  }
  return config as Config;
}

/** mac-server の bin/with-env と同じ KEY=VALUE の書式。空行と # の行は飛ばす。 */
function parseEnvFile(path: string, text: string): Config {
  const values = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed === "" || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq > 0) values.set(trimmed.slice(0, eq).trim(), trimmed.slice(eq + 1));
  }
  const url = values.get("JOTTOSS_URL");
  if (!url) throw new ConfigError(`${path} に JOTTOSS_URL の行が無い`);
  return withSecrets(url, values.get("JOTTOSS_CLIENT_ID"), values.get("JOTTOSS_CLIENT_SECRET"));
}

async function fromOnePassword(deps: ConfigDeps): Promise<Config> {
  const fields = FIELDS.map((name) => `label=${name}`).join(",");
  const result = await deps.op(["item", "get", OP_ITEM, "--vault", OP_VAULT, "--fields", fields, "--reveal", "--format", "json"]);
  if (!result.ok) {
    throw new ConfigError(
      `1Password の ${OP_VAULT}/${OP_ITEM} を読めない: ${result.message}\n` +
        `1Password のアプリを開いて解錠するか、環境変数 JOTTOSS_URL・JOTTOSS_CLIENT_ID・JOTTOSS_CLIENT_SECRET を渡す。`,
    );
  }
  const values = new Map<string, string>();
  try {
    const parsed: unknown = JSON.parse(result.stdout);
    for (const field of Array.isArray(parsed) ? parsed : [parsed]) {
      const { label, value } = (field ?? {}) as { label?: unknown; value?: unknown };
      if (typeof label === "string" && typeof value === "string") values.set(label, value);
    }
  } catch {
    // 値を含みうるので、出力そのものはエラーに載せない
    throw new ConfigError(`1Password の ${OP_VAULT}/${OP_ITEM} の読み取り結果が JSON でない`);
  }
  const url = values.get("JOTTOSS_URL");
  if (!url) throw new ConfigError(`1Password の ${OP_VAULT}/${OP_ITEM} に JOTTOSS_URL の欄が無い`);
  return withSecrets(url, values.get("JOTTOSS_CLIENT_ID"), values.get("JOTTOSS_CLIENT_SECRET"));
}

/** 解錠の確認を待つ時間。人がいない自動実行で、いつまでも止まらないようにする。 */
const OP_TIMEOUT_MS = 60_000;

export const nodeDeps: ConfigDeps = {
  env: process.env,
  home: homedir(),
  readFile: async (path) => {
    try {
      return await readFile(path, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw new ConfigError(`設定ファイルを読めない: ${path}`);
    }
  },
  op: (args) =>
    new Promise((resolve) => {
      execFile("op", args, { timeout: OP_TIMEOUT_MS, maxBuffer: 1024 * 1024 }, (error, stdout, stderr) => {
        if (!error) return resolve({ ok: true, stdout });
        const code = (error as NodeJS.ErrnoException).code;
        if (code === "ENOENT") return resolve({ ok: false, message: "op（1Password CLI）が無い" });
        if (error.killed) return resolve({ ok: false, message: `${OP_TIMEOUT_MS / 1000} 秒待っても解錠されなかった` });
        resolve({ ok: false, message: stderr.trim() || error.message });
      });
    }),
};
