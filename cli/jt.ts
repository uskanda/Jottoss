#!/usr/bin/env node
// jt: Jottoss の CLI。Node 24 の型除去でそのまま動くよう、消せる型注釈だけを使う。
import { writeFile } from "node:fs/promises";
import { createInterface } from "node:readline/promises";
import { text } from "node:stream/consumers";
import { addedWhen, titlesFrom } from "./bulk.ts";
import { type Config, ConfigError, loadConfig, nodeDeps } from "./config.ts";
import { backupWarning, eventLine, statsLines, type BackupStatus, type LoggedEvent, type WeekStats } from "./history.ts";
import { parseRepeat } from "./repeat.ts";

type Task = {
  id: string;
  title: string;
  status: string;
  created_at: string;
  hard_due: string | null;
  soft_target: string | null;
  recurrence: Record<string, unknown> | null;
  recurrence_label: string | null;
  show_from: string | null;
  project_id: string | null;
  tags: string[];
  suggested_tags: string[];
  date_suggestion: { field: string; date: string; phrase: string } | null;
};
type Project = { id: string; name: string; status: string; tags: string[]; active_count: number };
type ReviewTask = Task & { reviewed: boolean };
type Memo = {
  id: string;
  body: string;
  createdAt: number;
  archivedAt: number | null;
  sourceApp: string | null;
  attachments: unknown[];
  tags: string[];
};

const USAGE = `使い方:
  jt add <タイトル> [--due 日付] [--soft 日付] [--show 日付] [--project 名前] [--tag 名前]...
                       投入する（--due はハード期限、--soft は目安。日付は下の「日付」を見る。
                       --show は今やるに出す日で、その日まで一覧に出ない。繰り返しには使えない）
         [--repeat 規則] [--hard|--soft-date] [--until 日付] [--from 日付] [--lead 日数]
                       繰り返しにする（下の「繰り返し」を見る）
  jt add - [同じ指定]  標準入力の1行を1件として入れる（空の行は飛ばす。指定はどの行にも付く）
  jt ls [--all|--upcoming] [--project 名前|none] [--tag 名前] [--suggested]
                       active の一覧（--all は全状態。絞り込むと全状態から探す。
                       --suggested は承認待ちの提案があるもの。--upcoming は、これから出るもの）
  jt find <語>         状態に関係なくタイトルで探す
  jt edit <id> [--title 文] [--memo 文] [--due 日付|none] [--soft 日付|none] [--show 日付|none]
               [--project 名前|none] [--tag 名前]... [--no-tags]
               [--repeat 規則|none] [--hard|--soft-date] [--until 日付|none] [--from 日付] [--lead 日数]
                       直す。--tag は付け直しで、書いたタグだけが残る
  jt review            今週のレビュー（続ける / いつか / 捨てる）。入れた時期も出す
  jt done <id>         完了にする。繰り返しなら次の回ができる（id は一覧に出る末尾6文字でよい）
  jt date <id> [--dismiss]  タイトルから読んだ日付の候補を付ける（--dismiss は候補を消す）
  jt skip <id> [--undo]  繰り返しのこの回を飛ばす（完了にせず、日付を次の回へ進める。--undo で直前に飛ばしたのを戻す）
  jt drop <id>         捨てる（データは残る。探すと見つかり、jt restore で戻せる）
  jt restore <id>      今やるに戻す（捨てた・完了・寝かせ・いつかから）
  jt project           プロジェクトの一覧（--all はアーカイブも）
  jt project add <名前> [--tag 名前]...
  jt project archive <名前>     アーカイブする（unarchive で戻す）
  jt tags              使っているタグの一覧
  jt suggest <id> --tag 名前...  タグを提案する（承認待ちの提案を置き換える。エージェント向け）
  jt accept <id> [タグ]...       提案を承認する（タグを書かなければ全部）
  jt dismiss <id> [タグ]...      提案を断る（タグを書かなければ全部）
  jt calendar sync     ハード期限のあるタスクをすべてGoogleカレンダーと突き合わせる
  jt memo [--archive|--all] [--tag 名前]  メモの一覧（既定は Inbox）
  jt memo add <本文> [--tag 名前]...      メモを書く
  jt memo tag <id> [+]名前... [-名前]...  タグを足す（+ は省ける）・外す。ほかのタグは残る
  jt memo find <語>              アーカイブも含めて本文で探す
  jt memo task <id> [--title 文] メモからタスクを作る（メモは残る。同じメモからは1つだけ）
  jt stats [--weeks 数]          週ごとの件数（投入・完了・捨てた・寝かせへ・寝かせから）。既定は8週
  jt log [--by user|claude|cron] [--since 日付] [--until 日付] [--task id] [--limit 数]
                       操作の記録を新しい順に出す（既定は50件）。編集は、変えた項目と前後の値も出す
  jt export [--out ファイル]     全部を JSON で書き出す（省くと標準出力。添付とメディアの実体は入らない）
  jt backup            クラウド（R2）に毎日置くバックアップの一覧（新しい30日分）
  jt backup get <日付> [--out ファイル]   その日のバックアップを取り出す
  jt backup now        今すぐ1つ置く（その日のものを置き換える）

日付: YYYY-MM-DD のほか、明日、明後日、金曜、来週金曜、12/31、3月15日、月末、来月末、週末、3日後 のように書ける。
  読むのはサーバーで、今日（日本時間）を基準にする。--due・--soft・--show で使える。
  タイトルにこうした語があると、日付の候補として出る。「まで」「〆」「締切」があれば期限、無ければ目安の候補になる。
  候補は jt date <id> で付けるまで、日付にならない。タイトルは書き換えない。

繰り返し: --repeat に次のように書く。完了にすると次の回ができ、その日が来ると今やるに出る。
  毎日、平日、毎週土曜、月・水、毎月19日、毎月末日、毎年10月31日
  3日ごと、2週間ごとの土曜、3か月ごと、2年ごと（--from は数え始める基準日。省くと最初の回の日付）
  完了の10日後、完了の6か月後（完了した日から数える）
  最初の回は --due か --soft の日付にする。省くと、今日以降の最初の回になる
  --hard は各回の日付をハード期限に、--soft-date は目安にする。省くと、日付のある欄（無ければ目安）を使う
  --until は終了日（この日を含む）、--lead は何日前から今やるに出すか

接続先: 次の順に探す（正は 1Password の保管庫 aimac の項目 jottoss）。
  環境変数 JOTTOSS_URL（と JOTTOSS_CLIENT_ID、JOTTOSS_CLIENT_SECRET）
  環境変数 JOTTOSS_CONFIG で指した設定ファイル
  ~/.config/jottoss/config.json（例: ローカル開発用の {"url": "http://localhost:8787"}）
  ~/.config/jottoss/env（mac-server の deploy が 1Password から書く）
  op で 1Password を直接読む`;

const STATUS_LABEL: Record<string, string> = {
  active: "",
  dormant: "寝かせ",
  someday: "いつか",
  done: "完了",
  dropped: "捨てた",
};

class CliError extends Error {}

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

/** プロジェクトの名前を引くための表。一覧を出す前に1回だけ読む。 */
let projectNames = new Map<string, string>();

async function loadProjects(config: Config): Promise<Project[]> {
  const { projects } = await api<{ projects: Project[] }>(config, "GET", "/api/projects?status=all");
  projectNames = new Map(projects.map((p) => [p.id, p.name]));
  return projects;
}

/** 名前の完全一致か、1つに決まる部分一致でプロジェクトを選ぶ。 */
async function resolveProject(config: Config, name: string): Promise<Project> {
  const projects = await loadProjects(config);
  const exact = projects.filter((p) => p.name === name);
  const matches = exact.length > 0 ? exact : projects.filter((p) => p.name.includes(name));
  if (matches.length === 1) return matches[0]!;
  if (matches.length === 0) throw new CliError(`「${name}」というプロジェクトは無い。jt project で一覧を見る`);
  throw new CliError(`「${name}」に当てはまるプロジェクトが複数ある: ${matches.map((p) => p.name).join("、")}`);
}

function line(task: Task): string {
  const parts = [shortId(task.id), task.title];
  const label = STATUS_LABEL[task.status];
  if (label) parts.push(`[${label}]`);
  if (task.project_id) parts.push(`@${projectNames.get(task.project_id) ?? "?"}`);
  if (task.tags.length > 0) parts.push(task.tags.map((t) => `#${t}`).join(" "));
  if (task.suggested_tags.length > 0) parts.push(`提案 ${task.suggested_tags.map((t) => `#${t}`).join(" ")}`);
  if (task.hard_due) parts.push(`期限 ${task.hard_due}`);
  if (task.soft_target) parts.push(`目安 ${task.soft_target}`);
  if (task.recurrence_label) parts.push(`繰り返し ${task.recurrence_label}`);
  if (task.date_suggestion) parts.push(`日付の候補 ${dateSuggested(task.date_suggestion)}`);
  return parts.join("  ");
}

const dateSuggested = (s: { field: string; date: string }) => `${s.field === "hard_due" ? "期限" : "目安"} ${s.date}`;

function takeOption(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  if (i === -1) return undefined;
  const [, value] = args.splice(i, 2);
  if (!value) throw new CliError(`${name} に値を付ける`);
  return value;
}

/** 何度も書ける指定を、書いた順にすべて取り出す。 */
function takeOptions(args: string[], name: string): string[] {
  const values: string[] = [];
  for (let value = takeOption(args, name); value !== undefined; value = takeOption(args, name)) values.push(value);
  return values;
}

function takeFlag(args: string[], name: string): boolean {
  const i = args.indexOf(name);
  if (i !== -1) args.splice(i, 1);
  return i !== -1;
}

/** --project の値を project_id にする。none は未分類、指定が無ければ undefined。 */
async function takeProject(config: Config, args: string[]): Promise<string | null | undefined> {
  const name = takeOption(args, "--project");
  if (name === undefined) return undefined;
  return name === "none" ? null : (await resolveProject(config, name)).id;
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

const RULE_FLAGS = ["--hard", "--soft-date", "--until", "--from", "--lead"];

/** 繰り返しの指定を読む。current は直すタスクの今の規則で、--repeat を省いたときに、書いたところだけを変えるのに使う。 */
function takeRecurrence(args: string[]): (current: Record<string, unknown> | null) => Record<string, unknown> | null | undefined {
  const given = RULE_FLAGS.some((flag) => args.includes(flag));
  const repeat = takeOption(args, "--repeat");
  const hard = takeFlag(args, "--hard");
  const soft = takeFlag(args, "--soft-date");
  const until = takeOption(args, "--until");
  const anchor = takeOption(args, "--from");
  const lead = takeOption(args, "--lead");
  if (hard && soft) throw new CliError("--hard と --soft-date はどちらか一方だけ書く");
  if (repeat === "none") {
    if (given) throw new CliError("--repeat none と、繰り返しの細かい指定は一緒に書けない");
    return () => null;
  }
  const rule = repeat === undefined ? undefined : parseRepeat(repeat);
  if (rule === null) throw new CliError(`「${repeat}」は繰り返しとして読めない。例: 毎月19日、2週間ごとの土曜、完了の6か月後`);
  if (lead !== undefined && !/^\d+$/.test(lead)) throw new CliError("--lead は日数で書く。例: --lead 3");
  const details = {
    ...(hard || soft ? { date_field: hard ? "hard_due" : "soft_target" } : {}),
    ...(until !== undefined ? { until: dateOrNone(until) } : {}),
    ...(anchor !== undefined ? { anchor } : {}),
    ...(lead !== undefined ? { lead_days: Number(lead) } : {}),
  };
  return (current) => {
    if (!rule && !given) return undefined;
    if (rule) {
      // 規則を書き直しても、終了日・出す日・日付の種類は、書かなければ今のままにする。
      const kept = current && { until: current.until, lead_days: current.lead_days, date_field: current.date_field };
      return { ...kept, ...rule, ...details };
    }
    if (!current) throw new CliError("--repeat で繰り返しの規則を書く。例: --repeat 毎月19日");
    return { ...current, ...details };
  };
}

/** 今やるにまだ出ていないものなら、出る日を添える。 */
function whenShown(task: Task): string {
  const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Tokyo" });
  return task.show_from && task.show_from > today ? `（${task.show_from} に今やるへ出ます）` : "";
}

async function add(config: Config, args: string[]) {
  const hard_due = takeOption(args, "--due");
  const soft_target = takeOption(args, "--soft");
  const show_from = takeOption(args, "--show");
  const project_id = await takeProject(config, args);
  const tags = takeOptions(args, "--tag");
  const recurrence = takeRecurrence(args)(null);
  const given = args.join(" ").trim();
  if (!given) throw new CliError("タイトルを書く。例: jt add 税金の書類を出す");
  // - だけなら、標準入力の1行を1件として入れる。付けた日付やタグは、どの行にも付く。
  const titles = given === "-" ? titlesFrom(await text(process.stdin)) : [given];
  if (titles.length === 0) throw new CliError("標準入力に行が無い。例: printf '牛乳を買う\\n本を返す\\n' | jt add -");
  for (const [i, title] of titles.entries()) {
    try {
      const { task } = await api<{ task: Task }>(config, "POST", "/api/tasks", { title, hard_due, soft_target, show_from, project_id, tags, recurrence });
      console.log(`入れました: ${line(task)}${whenShown(task)}`);
      const suggested = task.date_suggestion;
      if (suggested) {
        console.log(`「${suggested.phrase}」を ${dateSuggested(suggested)} と読みました。まだ付けていません。`);
        console.log(`付ける: jt date ${shortId(task.id)}   候補を消す: jt date ${shortId(task.id)} --dismiss`);
      }
    } catch (error) {
      if (given !== "-") throw error;
      // 通信が切れたときも、どこまで入ったかを出す。同じ入力をもう一度流すと、入った行が2件になる。
      const why = error instanceof Error ? error.message : String(error);
      const rest = titles.slice(i).join("\n");
      throw new CliError(`${i}件入れたところで止まりました（${why}）。入っていない行:\n${rest}`);
    }
  }
  if (given === "-") console.log(`${titles.length}件入れました。`);
}

async function ls(config: Config, args: string[]) {
  const all = takeFlag(args, "--all");
  const upcoming = takeFlag(args, "--upcoming");
  if (all && upcoming) throw new CliError("--all と --upcoming はどちらか一方だけ書く");
  const query = new URLSearchParams();
  const project = takeOption(args, "--project");
  if (project !== undefined) query.set("project", project === "none" ? "none" : (await resolveProject(config, project)).id);
  else await loadProjects(config);
  const tag = takeOption(args, "--tag");
  if (tag !== undefined) query.set("tag", tag);
  if (takeFlag(args, "--suggested")) query.set("suggested", "1");
  const narrowed = query.size > 0;
  if (all) query.set("status", "all");
  if (upcoming) query.set("upcoming", "1");
  const { tasks, dormant_count, upcoming_count } = await api<{ tasks: Task[]; dormant_count: number; upcoming_count: number }>(
    config,
    "GET",
    `/api/tasks?${query}`,
  );
  if (upcoming) {
    console.log(tasks.length > 0 ? tasks.map((t) => `${line(t)}${whenShown(t)}`).join("\n") : "これから出るものはありません。");
    return;
  }
  const empty = narrowed ? "当てはまるタスクはありません。" : all ? "タスクはまだありません。" : "今やるものはありません。";
  console.log(tasks.length > 0 ? tasks.map(line).join("\n") : empty);
  if (!all && !narrowed && upcoming_count > 0) console.log(`\nこれから出るもの ${upcoming_count}件（jt ls --upcoming で見る）`);
  if (!all && !narrowed && dormant_count > 0) console.log(`\n寝かせ ${dormant_count}件（jt ls --all で全部を見る）`);
}

async function find(config: Config, args: string[]) {
  const q = args.join(" ").trim();
  if (!q) throw new CliError("探す語を書く。例: jt find 税金");
  await loadProjects(config);
  const { tasks } = await api<{ tasks: Task[] }>(config, "GET", `/api/tasks?q=${encodeURIComponent(q)}`);
  console.log(tasks.length > 0 ? tasks.map(line).join("\n") : `「${q}」を含むタスクはありません。`);
}

async function done(config: Config, args: string[]) {
  const task = await resolveTask(config, args[0]);
  const { task: updated, next } = await api<{ task: Task; next: Task | null }>(config, "PATCH", `/api/tasks/${task.id}`, { status: "done" });
  console.log(`完了にしました: ${line(updated)}`);
  if (next) console.log(`次の回: ${line(next)}${whenShown(next)}`);
  else if (updated.recurrence) console.log("終了日になったので、繰り返しはこれで終わりです。");
}

/** タイトルから読んだ日付の候補を、付けるか消す。 */
async function date(config: Config, args: string[]) {
  const dismiss = takeFlag(args, "--dismiss");
  const task = await resolveTask(config, args[0]);
  if (!task.date_suggestion) throw new CliError("このタスクに日付の候補は無い");
  const { task: updated } = await api<{ task: Task }>(config, "POST", `/api/tasks/${task.id}/date-suggestion/${dismiss ? "dismiss" : "accept"}`);
  await loadProjects(config);
  console.log(`${dismiss ? "候補を消しました" : "付けました"}: ${line(updated)}`);
}

async function skip(config: Config, args: string[]) {
  const undo = takeFlag(args, "--undo");
  const task = await resolveTask(config, args[0]);
  const { task: moved } = await api<{ task: Task }>(config, "POST", `/api/tasks/${task.id}/skip`, undo ? { undo: true } : {});
  await loadProjects(config);
  console.log(`${undo ? "飛ばしたのを戻しました" : "この回を飛ばしました"}: ${line(moved)}${whenShown(moved)}`);
  if (!undo) console.log(`元に戻すには: jt skip ${shortId(moved.id)} --undo`);
}

async function drop(config: Config, args: string[]) {
  const task = await resolveTask(config, args[0]);
  const { task: updated } = await api<{ task: Task }>(config, "PATCH", `/api/tasks/${task.id}`, { status: "dropped" });
  console.log(`捨てました（やらないと決められました）: ${line(updated)}`);
}

async function restore(config: Config, args: string[]) {
  const task = await resolveTask(config, args[0]);
  const { task: updated } = await api<{ task: Task }>(config, "PATCH", `/api/tasks/${task.id}`, { status: "active" });
  console.log(`今やるに戻しました: ${line(updated)}`);
}

const dateOrNone = (value: string | undefined) => (value === "none" ? null : value);

async function edit(config: Config, args: string[]) {
  const change: Record<string, unknown> = {
    title: takeOption(args, "--title"),
    memo: dateOrNone(takeOption(args, "--memo")),
    hard_due: dateOrNone(takeOption(args, "--due")),
    soft_target: dateOrNone(takeOption(args, "--soft")),
    show_from: dateOrNone(takeOption(args, "--show")),
    project_id: await takeProject(config, args),
  };
  const tags = takeOptions(args, "--tag");
  if (takeFlag(args, "--no-tags")) change.tags = [];
  else if (tags.length > 0) change.tags = tags;
  const recurrence = takeRecurrence(args);
  const repeats = recurrence({}) !== undefined;
  if (!repeats && Object.values(change).every((v) => v === undefined)) throw new CliError("直す項目を書く。例: jt edit a1b2c3 --due 2027-03-15");
  const task = await resolveTask(config, args[0]);
  change.recurrence = recurrence(task.recurrence);
  const { task: updated } = await api<{ task: Task }>(config, "PATCH", `/api/tasks/${task.id}`, change);
  await loadProjects(config);
  console.log(`直しました: ${line(updated)}${whenShown(updated)}`);
}

function projectLine(p: Project): string {
  const parts = [p.name, `今やる ${p.active_count}件`];
  if (p.status === "archived") parts.push("[アーカイブ]");
  if (p.tags.length > 0) parts.push(p.tags.map((t) => `#${t}`).join(" "));
  return parts.join("  ");
}

async function project(config: Config, args: string[]) {
  const [sub, ...rest] = args;
  if (sub === "add") {
    const tags = takeOptions(rest, "--tag");
    const name = rest.join(" ").trim();
    if (!name) throw new CliError("名前を書く。例: jt project add 確定申告");
    const { project: created } = await api<{ project: Project }>(config, "POST", "/api/projects", { name, tags });
    console.log(`作りました: ${projectLine(created)}`);
    return;
  }
  if (sub === "archive" || sub === "unarchive") {
    const name = rest.join(" ").trim();
    if (!name) throw new CliError(`名前を書く。例: jt project ${sub} 確定申告`);
    const target = await resolveProject(config, name);
    const status = sub === "archive" ? "archived" : "active";
    const { project: updated } = await api<{ project: Project }>(config, "PATCH", `/api/projects/${target.id}`, { status });
    console.log(`${sub === "archive" ? "アーカイブしました" : "戻しました"}: ${projectLine(updated)}`);
    return;
  }
  if (sub !== undefined && sub !== "ls" && sub !== "--all") throw new CliError(`知らないコマンド: project ${sub}\n\n${USAGE}`);
  const all = args.includes("--all");
  const { projects } = await api<{ projects: Project[] }>(config, "GET", `/api/projects${all ? "?status=all" : ""}`);
  console.log(projects.length > 0 ? projects.map(projectLine).join("\n") : "プロジェクトはまだありません。jt project add <名前> で作れます。");
}

async function tags(config: Config) {
  const { tags: list } = await api<{ tags: { name: string; count: number }[] }>(config, "GET", "/api/tags");
  console.log(list.length > 0 ? list.map((t) => `#${t.name}  ${t.count}件`).join("\n") : "タグはまだありません。");
}

async function suggest(config: Config, args: string[]) {
  const tags = takeOptions(args, "--tag");
  if (tags.length === 0) throw new CliError("提案するタグを書く。例: jt suggest a1b2c3 --tag お金");
  const task = await resolveTask(config, args[0]);
  const { task: updated } = await api<{ task: Task }>(config, "POST", `/api/tasks/${task.id}/suggestions`, { tags });
  await loadProjects(config);
  console.log(`提案しました: ${line(updated)}`);
}

/** 提案を承認するか断る。タグを書かなければ、そのタスクの提案すべてを対象にする。 */
async function resolveSuggestions(config: Config, args: string[], action: "accept" | "dismiss") {
  let task = await resolveTask(config, args[0]);
  const names = args.length > 1 ? args.slice(1).map((name) => name.replace(/^#/, "")) : task.suggested_tags;
  if (names.length === 0) throw new CliError("このタスクに承認待ちの提案は無い");
  for (const tag of names) {
    ({ task } = await api<{ task: Task }>(config, "POST", `/api/tasks/${task.id}/suggestions/${action}`, { tag }));
  }
  await loadProjects(config);
  console.log(`${action === "accept" ? "承認しました" : "断りました"}: ${line(task)}`);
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
  await loadProjects(config);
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
      process.stdout.write(`(${i + 1}/${pending.length}) ${line(task)}  ${addedWhen(task.created_at)} > `);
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

async function calendar(config: Config, args: string[]) {
  if (args[0] !== "sync") throw new CliError("使い方: jt calendar sync");
  const { written, failed } = await api<{ written: number; failed: number }>(config, "POST", "/api/calendar/sync");
  console.log(`カレンダーに書いた: ${written}件${failed > 0 ? `、失敗: ${failed}件（毎日の処理で取り直す）` : ""}`);
}

function memoLine(memo: Memo): string {
  const date = new Date(memo.createdAt).toLocaleDateString("sv-SE", { timeZone: "Asia/Tokyo" });
  const body = memo.body.replace(/\s+/g, " ").trim();
  const parts = [shortId(memo.id), date, body.length > 60 ? `${body.slice(0, 60)}…` : body || "（本文なし）"];
  if (memo.attachments.length > 0) parts.push(`添付${memo.attachments.length}`);
  if (memo.archivedAt != null) parts.push("[アーカイブ]");
  if (memo.tags.length > 0) parts.push(memo.tags.map((t) => `#${t}`).join(" "));
  if (memo.sourceApp) parts.push(`from ${memo.sourceApp}`);
  return parts.join("  ");
}

async function memo(config: Config, args: string[]) {
  const [sub, ...rest] = args;
  if (sub === "add") {
    const tags = takeOptions(rest, "--tag");
    const body = rest.join(" ").trim();
    if (!body) throw new CliError("本文を書く。例: jt memo add 気になった本のメモ");
    const { memo: created } = await api<{ memo: Memo }>(config, "POST", "/api/memos", { id: crypto.randomUUID(), body, sourceApp: "jt", tags });
    console.log(`書きました: ${memoLine(created)}`);
    return;
  }
  if (sub === "tag") {
    const [given, ...names] = rest;
    const remove = names.filter((n) => n.startsWith("-")).map((n) => n.slice(1).replace(/^#/, ""));
    const add = names.filter((n) => !n.startsWith("-")).map((n) => n.replace(/^\+/, "").replace(/^#/, ""));
    if (add.length + remove.length === 0) throw new CliError("タグを書く。例: jt memo tag a1b2c3 読む -あとで");
    const target = await resolveMemo(config, given);
    const { memo: tagged } = await api<{ memo: Memo }>(config, "POST", `/api/memos/${target.id}/tags`, { add, remove });
    console.log(`タグを直しました: ${memoLine(tagged)}`);
    return;
  }
  if (sub === "find") {
    const q = rest.join(" ").trim();
    if (!q) throw new CliError("探す語を書く。例: jt memo find 本");
    const { memos } = await api<{ memos: Memo[] }>(config, "GET", `/api/memos?view=all&q=${encodeURIComponent(q)}`);
    console.log(memos.length > 0 ? memos.map(memoLine).join("\n") : `「${q}」を含むメモはありません。`);
    return;
  }
  if (sub === "task") {
    const title = takeOption(rest, "--title");
    const target = await resolveMemo(config, rest[0]);
    const { task, created } = await api<{ task: Task; created: boolean }>(config, "POST", `/api/memos/${target.id}/task`, title ? { title } : {});
    await loadProjects(config);
    console.log(`${created ? "タスクにしました" : "このメモからはもう作ってあります"}: ${line(task)}`);
    return;
  }
  const options = [...args];
  const tag = takeOption(options, "--tag");
  const [first] = options;
  const view = first === "--archive" ? "archive" : first === "--all" ? "all" : first === undefined || first === "ls" ? "inbox" : undefined;
  if (!view) throw new CliError(`知らないコマンド: memo ${first}\n\n${USAGE}`);
  const query = new URLSearchParams({ view });
  if (tag !== undefined) query.set("tag", tag.replace(/^#/, ""));
  const { memos } = await api<{ memos: Memo[] }>(config, "GET", `/api/memos?${query}`);
  console.log(memos.length > 0 ? memos.map(memoLine).join("\n") : "メモはありません。");
}

async function stats(config: Config, args: string[]) {
  const weeks = takeOption(args, "--weeks");
  const { weeks: list, backup } = await api<{ weeks: WeekStats[]; backup?: BackupStatus }>(config, "GET", `/api/stats${weeks === undefined ? "" : `?weeks=${encodeURIComponent(weeks)}`}`);
  console.log([...statsLines(list), ...backupWarning(backup)].join("\n"));
}

async function log(config: Config, args: string[]) {
  const query = new URLSearchParams();
  for (const name of ["by", "since", "until", "limit"]) {
    const value = takeOption(args, `--${name}`);
    if (value !== undefined) query.set(name, value);
  }
  const task = takeOption(args, "--task");
  if (task !== undefined) query.set("task", (await resolveTask(config, task)).id);
  const { events } = await api<{ events: LoggedEvent[] }>(config, "GET", `/api/events?${query}`);
  console.log(events.length > 0 ? events.map(eventLine).join("\n") : "当てはまる記録はありません。");
}

/** JSON をファイルに書くか、標準出力に出す。 */
async function emit(data: unknown, out: string | undefined, what: string) {
  const text = `${JSON.stringify(data, null, 2)}\n`;
  if (out === undefined) {
    process.stdout.write(text);
    return;
  }
  await writeFile(out, text);
  console.error(`${what}を ${out} に書きました。`);
}

async function exportAll(config: Config, args: string[]) {
  const out = takeOption(args, "--out");
  await emit(await api<unknown>(config, "GET", "/api/export"), out, "書き出し");
}

async function backup(config: Config, args: string[]) {
  const [sub, ...rest] = args;
  if (sub === "get") {
    const out = takeOption(rest, "--out");
    const [date] = rest;
    if (!date) throw new CliError("日付を書く。例: jt backup get 2026-12-30");
    await emit(await api<unknown>(config, "GET", `/api/backups/${encodeURIComponent(date)}`), out, `${date} のバックアップ`);
    return;
  }
  if (sub === "now") {
    const { backup: made } = await api<{ backup: { date: string; size_bytes: number } }>(config, "POST", "/api/backups");
    console.log(`置きました: ${made.date}  ${made.size_bytes}バイト`);
    return;
  }
  if (sub !== undefined && sub !== "ls") throw new CliError(`知らないコマンド: backup ${sub}\n\n${USAGE}`);
  const { backups } = await api<{ backups: { date: string; size_bytes: number }[] }>(config, "GET", "/api/backups");
  console.log(backups.length > 0 ? backups.map((b) => `${b.date}  ${b.size_bytes}バイト`).join("\n") : "バックアップはまだありません。");
}

/** 一覧に出る末尾6文字か、完全な id からメモを1つ決める。新しい200件から探す。 */
async function resolveMemo(config: Config, given: string | undefined): Promise<Memo> {
  if (!given) throw new CliError("id を指定する");
  const { memos } = await api<{ memos: Memo[] }>(config, "GET", "/api/memos?view=all&limit=200");
  const wanted = given.toLowerCase();
  const matches = memos.filter((m) => m.id.toLowerCase() === wanted || m.id.toLowerCase().endsWith(wanted));
  if (matches.length === 1) return matches[0]!;
  if (matches.length === 0) throw new CliError(`id が ${given} のメモは新しい200件に無い`);
  throw new CliError(`${given} に当てはまるメモが複数ある:\n${matches.map(memoLine).join("\n")}`);
}

async function main(argv: string[]) {
  const [command, ...args] = argv;
  if (!command || command === "help" || command === "--help") {
    console.log(USAGE);
    return;
  }
  const commands: Record<string, (config: Config, args: string[]) => Promise<void>> = {
    add,
    ls,
    find,
    edit,
    review,
    done,
    date,
    skip,
    drop,
    restore,
    project,
    tags,
    suggest,
    accept: (config, args) => resolveSuggestions(config, args, "accept"),
    dismiss: (config, args) => resolveSuggestions(config, args, "dismiss"),
    calendar,
    memo,
    stats,
    log,
    export: exportAll,
    backup,
  };
  const run = commands[command];
  if (!run) throw new CliError(`知らないコマンド: ${command}\n\n${USAGE}`);
  await run(await loadConfig(nodeDeps), args);
}

main(process.argv.slice(2)).catch((error: unknown) => {
  console.error(error instanceof CliError || error instanceof ConfigError ? error.message : error);
  process.exitCode = 1;
});
