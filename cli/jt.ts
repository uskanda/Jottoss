#!/usr/bin/env node
// jt: Jottoss の CLI。Node 24 の型除去でそのまま動くよう、消せる型注釈だけを使う。
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";

type Config = { url: string; clientId?: string; clientSecret?: string };
type Task = { id: string; title: string; status: string; hard_due: string | null; soft_target: string | null };
type ReviewTask = Task & { reviewed: boolean };

const USAGE = `使い方:
  jt add <タイトル> [--due YYYY-MM-DD] [--soft YYYY-MM-DD]   投入する（--due はハード期限、--soft は目安）
  jt ls [--all]        active の一覧（--all は全状態）
  jt find <語>         状態に関係なくタイトルで探す
  jt review            今週のレビュー（続ける / いつか / 捨てる）
  jt done <id>         完了にする（id は一覧に出る末尾6文字でよい）

設定: ~/.config/jottoss/config.json に {"url": "...", "clientId": "...", "clientSecret": "..."} を置く。
環境変数 JOTTOSS_CONFIG で設定ファイルの場所を変えられる。`;

const STATUS_LABEL: Record<string, string> = {
  active: "",
  dormant: "寝かせ",
  someday: "いつか",
  done: "完了",
  dropped: "捨てた",
};

class CliError extends Error {}

async function loadConfig(): Promise<Config> {
  const path = process.env.JOTTOSS_CONFIG ?? join(homedir(), ".config", "jottoss", "config.json");
  let config: unknown;
  try {
    config = JSON.parse(await readFile(path, "utf8"));
  } catch {
    throw new CliError(`設定ファイルを読めない: ${path}\n\n${USAGE}`);
  }
  if (typeof config !== "object" || config === null || typeof (config as Config).url !== "string") {
    throw new CliError(`設定ファイルに url が無い: ${path}`);
  }
  return config as Config;
}

async function api<T>(config: Config, method: string, path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = { accept: "application/json" };
  if (config.clientId && config.clientSecret) {
    headers["CF-Access-Client-Id"] = config.clientId;
    headers["CF-Access-Client-Secret"] = config.clientSecret;
  }
  if (body !== undefined) headers["content-type"] = "application/json";
  const res = await fetch(new URL(path, config.url), {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: "manual", // Access のログイン画面へ飛ばされたら、それを失敗として扱う
  });
  if (!res.headers.get("content-type")?.includes("application/json")) {
    throw new CliError(`API が JSON を返さなかった (HTTP ${res.status})。url と Service Token を確かめる`);
  }
  const data = (await res.json()) as T & { error?: string };
  if (!res.ok) throw new CliError(data.error ?? `HTTP ${res.status}`);
  return data;
}

const shortId = (id: string) => id.slice(-6).toLowerCase();

function line(task: Task): string {
  const parts = [shortId(task.id), task.title];
  const label = STATUS_LABEL[task.status];
  if (label) parts.push(`[${label}]`);
  if (task.hard_due) parts.push(`期限 ${task.hard_due}`);
  if (task.soft_target) parts.push(`目安 ${task.soft_target}`);
  return parts.join("  ");
}

function takeOption(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  if (i === -1) return undefined;
  const [, value] = args.splice(i, 2);
  if (!value) throw new CliError(`${name} に日付を付ける`);
  return value;
}

/** 一覧に出る末尾6文字か、完全な id からタスクを1つ決める。 */
async function resolveTask(config: Config, given: string | undefined): Promise<Task> {
  if (!given) throw new CliError("id を指定する");
  const { tasks } = await api<{ tasks: Task[] }>(config, "GET", "/api/tasks?status=all");
  const wanted = given.toUpperCase();
  const matches = tasks.filter((t) => t.id === wanted || t.id.endsWith(wanted));
  if (matches.length === 1) return matches[0]!;
  if (matches.length === 0) throw new CliError(`id が ${given} のタスクは無い`);
  throw new CliError(`${given} に当てはまるタスクが複数ある:\n${matches.map(line).join("\n")}`);
}

async function add(config: Config, args: string[]) {
  const hard_due = takeOption(args, "--due");
  const soft_target = takeOption(args, "--soft");
  const title = args.join(" ").trim();
  if (!title) throw new CliError("タイトルを書く。例: jt add 税金の書類を出す");
  const { task } = await api<{ task: Task }>(config, "POST", "/api/tasks", { title, hard_due, soft_target });
  console.log(`入れました: ${line(task)}`);
}

async function ls(config: Config, args: string[]) {
  const all = args.includes("--all");
  const { tasks, dormant_count } = await api<{ tasks: Task[]; dormant_count: number }>(
    config,
    "GET",
    all ? "/api/tasks?status=all" : "/api/tasks",
  );
  console.log(tasks.length > 0 ? tasks.map(line).join("\n") : all ? "タスクはまだありません。" : "今やるものはありません。");
  if (!all && dormant_count > 0) console.log(`\n寝かせ ${dormant_count}件（jt ls --all で全部を見る）`);
}

async function find(config: Config, args: string[]) {
  const q = args.join(" ").trim();
  if (!q) throw new CliError("探す語を書く。例: jt find 税金");
  const { tasks } = await api<{ tasks: Task[] }>(config, "GET", `/api/tasks?q=${encodeURIComponent(q)}`);
  console.log(tasks.length > 0 ? tasks.map(line).join("\n") : `「${q}」を含むタスクはありません。`);
}

async function done(config: Config, args: string[]) {
  const task = await resolveTask(config, args[0]);
  const { task: updated } = await api<{ task: Task }>(config, "PATCH", `/api/tasks/${task.id}`, { status: "done" });
  console.log(`完了にしました: ${line(updated)}`);
}

const REVIEW_KEYS: Record<string, { action: string; label: string }> = {
  k: { action: "keep", label: "続ける" },
  s: { action: "someday", label: "いつか" },
  d: { action: "drop", label: "捨てる" },
};

async function review(config: Config) {
  const { week, tasks, dropped_this_week } = await api<{
    week: string;
    tasks: ReviewTask[];
    dropped_this_week: number;
  }>(config, "GET", "/api/review");
  const pending = tasks.filter((t) => !t.reviewed);
  console.log(`今週のレビュー (${week})`);
  if (pending.length === 0) {
    console.log(tasks.length > 0 ? "今週の分は仕分け済みです。" : "今週見直すものはありません。");
    console.log(`今週捨てた: ${dropped_this_week}件`);
    return;
  }
  console.log("k: 続ける  s: いつか  d: 捨てる  Enter: スキップ\n");
  // 行を順に読む。パイプで答えを渡したときも、先に届いた行を取りこぼさない。
  const rl = createInterface({ input: process.stdin });
  const answers = rl[Symbol.asyncIterator]();
  let dropped = dropped_this_week;
  try {
    for (const [i, task] of pending.entries()) {
      process.stdout.write(`(${i + 1}/${pending.length}) ${line(task)} > `);
      const next = await answers.next();
      if (next.done) {
        console.log("\n  残りはそのままにしました");
        break;
      }
      const choice = REVIEW_KEYS[next.value.trim().toLowerCase()];
      if (!choice) {
        console.log("  そのままにしました");
        continue;
      }
      const result = await api<{ dropped_this_week: number }>(config, "POST", `/api/review/${task.id}`, {
        action: choice.action,
      });
      dropped = result.dropped_this_week;
      console.log(`  ${choice.label}にしました`);
    }
  } finally {
    rl.close();
  }
  console.log(`\n今週捨てた: ${dropped}件`);
}

async function main(argv: string[]) {
  const [command, ...args] = argv;
  if (!command || command === "help" || command === "--help") {
    console.log(USAGE);
    return;
  }
  const commands: Record<string, (config: Config, args: string[]) => Promise<void>> = { add, ls, find, review, done };
  const run = commands[command];
  if (!run) throw new CliError(`知らないコマンド: ${command}\n\n${USAGE}`);
  await run(await loadConfig(), args);
}

main(process.argv.slice(2)).catch((error: unknown) => {
  console.error(error instanceof CliError ? error.message : error);
  process.exitCode = 1;
});
