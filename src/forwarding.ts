// メモの転送。Android のアプリが端末で行っていた振り分けと送信を、サーバーのアクションとして行う。
// 設定は秘密の環境変数 FORWARDING に JSON で置く（docs/forwarding.md）。設定が無ければ何もしない。
//
// 流れは2段ある。
// 1. 振り分け: 前回より後に変わったメモ（rev が進んだメモ）を規則に当て、合った転送先ごとに memo_delivery に
//    送信待ち（PENDING）の行を作る。メモと転送先の組は一度だけ送る。タグを付けたときにも rev が進むので、
//    タグの規則は付けた時点で合う。
// 2. 送信: 送信待ちの行を順に送る。一時的な失敗は間を空けて送り直し、6回目で失敗（FAILED）にする。
// 応答の後（waitUntil）と、10分ごとの Cron で動く。

import type { MemoDto } from "./memo-contract";
import { changesSince, currentRev, getMemo, type Stores } from "./memos";

export type WebhookDestination = { name: string; type: "webhook"; url: string; headers?: Record<string, string> };
export type TodoistDestination = {
  name: string;
  type: "todoist";
  token: string;
  projectId?: string;
  sectionId?: string;
  labels?: string[];
  priority?: number;
};
export type NotionDestination = {
  name: string;
  type: "notion";
  token: string;
  /** page はページの末尾に足す。dataSource はデータソースに1行足す。 */
  target: "page" | "dataSource";
  targetId: string;
  /** dataSource のときのタイトルの列の名前。 */
  titleProperty?: string;
};
export type Destination = WebhookDestination | TodoistDestination | NotionDestination;

/** 規則の条件。書いた項目はすべて満たす必要があり、1つの項目の中の値はどれか1つに合えばよい。 */
export type Condition = {
  tags?: string[];
  keywords?: string[];
  entryPoints?: string[];
  sourceApps?: string[];
  urlDomains?: string[];
  /** text、image、pdf、video。 */
  kinds?: string[];
};

export type Rule = {
  name: string;
  destination: string;
  when: Condition;
  /** true なら、合った後も次の規則を見る。 */
  continue?: boolean;
};

export type ForwardingConfig = { destinations: Destination[]; rules: Rule[] };

export type Forwarder = { config: ForwardingConfig; fetch: typeof fetch };

/** 転送の送り直しと、応答の後に送れなかった分を拾う Cron。wrangler.toml の3つ目と同じにする。 */
export const FORWARD_CRON = "*/10 * * * *";

/** 一時的な失敗の送り直しは、この回数まで。 */
export const MAX_RETRIES = 5;
/** 1回に送る件数。Cron と応答の後の、どちらの持ち時間にも収まるようにする。 */
const BATCH = 10;
/** 送っている最中の行を、ほかの実行が拾わないように押さえる時間。 */
const LEASE_MS = 5 * 60 * 1000;
/** Webhook に載せる添付の合計の上限。 */
export const WEBHOOK_MAX_BYTES = 10 * 1024 * 1024;
const CURSOR = "forwarded_rev";
/** 転送を始めた時刻。これより前に記録したメモは送らない。 */
const SINCE = "forwarded_since";

type Result = { kind: "sent" } | { kind: "retry"; reason: string } | { kind: "failed"; reason: string };

/** FORWARDING を読む。無ければ null。形が違えば理由を投げる。 */
export function parseForwarding(text: string | undefined): ForwardingConfig | null {
  if (!text?.trim()) return null;
  const value = JSON.parse(text) as Partial<ForwardingConfig>;
  if (!Array.isArray(value.destinations) || !Array.isArray(value.rules)) throw new Error("destinations と rules が要る");
  const names = new Set<string>();
  for (const d of value.destinations) {
    if (!d || typeof d.name !== "string" || !d.name) throw new Error("転送先に name が要る");
    if (names.has(d.name)) throw new Error(`転送先の名前「${d.name}」が重なっている`);
    names.add(d.name);
    if (d.type === "webhook" && typeof d.url !== "string") throw new Error(`転送先「${d.name}」に url が要る`);
    if ((d.type === "todoist" || d.type === "notion") && typeof d.token !== "string") throw new Error(`転送先「${d.name}」に token が要る`);
    if (d.type === "notion" && (typeof d.targetId !== "string" || (d.target !== "page" && d.target !== "dataSource"))) {
      throw new Error(`転送先「${d.name}」に target と targetId が要る`);
    }
    if (!["webhook", "todoist", "notion"].includes(d.type)) throw new Error(`転送先「${d.name}」の type が分からない`);
  }
  for (const r of value.rules) {
    if (!r || typeof r.destination !== "string" || !names.has(r.destination)) throw new Error(`規則「${r?.name}」の転送先が無い`);
    if (!r.when || typeof r.when !== "object") throw new Error(`規則「${r.name}」に when が要る`);
  }
  return value as ForwardingConfig;
}

// --- 振り分け ---

const URL_PATTERN = /https?:\/\/[^\s<>"'）」]+/g;

export function extractUrls(text: string): string[] {
  return [...new Set(text.match(URL_PATTERN) ?? [])];
}

function kindsOf(memo: MemoDto): string[] {
  const kinds = memo.attachments.map((a) =>
    a.mimeType.startsWith("image/") ? "image" : a.mimeType === "application/pdf" ? "pdf" : a.mimeType.startsWith("video/") ? "video" : "other",
  );
  return kinds.length > 0 ? kinds : ["text"];
}

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/** 空でない項目がすべて合えば true。条件が1つも無い規則は合わない。 */
export function matches(when: Condition, memo: MemoDto): boolean {
  const checks: boolean[] = [];
  const some = (values: string[] | undefined, test: (value: string) => boolean) => {
    if (values && values.length > 0) checks.push(values.some(test));
  };
  const body = memo.body.toLowerCase();
  some(when.tags, (tag) => memo.tags.includes(tag));
  some(when.keywords, (word) => body.includes(word.toLowerCase()));
  some(when.entryPoints, (entry) => memo.entryPoint === entry);
  some(when.sourceApps, (app) => memo.sourceApp === app);
  const hosts = extractUrls(memo.body).flatMap((u) => hostOf(u) ?? []);
  some(when.urlDomains, (domain) => {
    const d = domain.toLowerCase();
    return hosts.some((h) => h === d || h.endsWith(`.${d}`));
  });
  const kinds = kindsOf(memo);
  some(when.kinds, (kind) => kinds.includes(kind));
  return checks.length > 0 && checks.every(Boolean);
}

/** メモが合う規則の転送先の名前。上から順に見て、continue の無い規則に合ったところで止める。 */
export function route(config: ForwardingConfig, memo: MemoDto): string[] {
  const names: string[] = [];
  for (const rule of config.rules) {
    if (!matches(rule.when, memo)) continue;
    if (!names.includes(rule.destination)) names.push(rule.destination);
    if (!rule.continue) break;
  }
  return names;
}

/**
 * 前回より後に変わったメモを振り分け、送信待ちの行を作る。初めて動くときは、今あるメモを送らずに印だけ進める。
 * 設定を入れた途端に、これまでのメモがすべて送られないようにするためである。
 */
export async function routeChanged({ db }: Stores, config: ForwardingConfig, now: number): Promise<number> {
  const cursor = await db.prepare("SELECT value FROM memo_counter WHERE name = ?").bind(CURSOR).first<number>("value");
  if (cursor === null) {
    await db.batch([
      db.prepare("INSERT OR IGNORE INTO memo_counter (name, value) VALUES (?, ?)").bind(CURSOR, await currentRev(db)),
      db.prepare("INSERT OR IGNORE INTO memo_counter (name, value) VALUES (?, ?)").bind(SINCE, now),
    ]);
    return 0;
  }
  const since = (await db.prepare("SELECT value FROM memo_counter WHERE name = ?").bind(SINCE).first<number>("value")) ?? 0;
  // 先に印の行き先を決め、そこまでの変更だけを読む。読む間に変わったメモは rev が先へ進み、次の実行が拾う。
  const latest = await currentRev(db);
  const changed = await changesSince(db, cursor, latest);
  if (changed.length === 0) return 0;
  const statements: D1PreparedStatement[] = [];
  let made = 0;
  for (const memo of changed) {
    // 前の版の端末が送り直した古いメモは、転送を始める前のものなので送らない。
    if (memo.deletedAt != null || memo.createdAt < since) continue;
    const already = new Set(memo.deliveries.map((d) => d.destinationName));
    for (const name of route(config, memo)) {
      if (already.has(name)) continue;
      made++;
      statements.push(
        db
          .prepare(
            // 同時に動いた別の実行が先に作っていれば、一意の索引で弾かれて何もしない。
            `INSERT OR IGNORE INTO memo_delivery (id, memo_id, destination_name, status, last_error, sent_at, origin, attempts, next_at)
             VALUES (?, ?, ?, 'PENDING', NULL, NULL, 'SERVER', 0, ?)`,
          )
          .bind(crypto.randomUUID(), memo.id, name, now),
      );
    }
  }
  // 読んだところまで印を進める。送った結果は sendPending が rev を進めて端末と画面に届ける。
  statements.push(db.prepare("UPDATE memo_counter SET value = MAX(value, ?) WHERE name = ?").bind(latest, CURSOR));
  await db.batch(statements);
  return made;
}

// --- 送信 ---

type PendingRow = { id: string; memo_id: string; destination_name: string; attempts: number };

/** 送り直しの間隔。1回目の失敗の後は5分、その後は倍に延ばす。 */
export function retryDelayMs(attempts: number): number {
  return 5 * 60 * 1000 * 2 ** Math.max(0, attempts - 1);
}

/** 送信待ちの行を送る。送った件数を返す。 */
export async function sendPending(stores: Stores, forwarder: Forwarder, now: number): Promise<number> {
  const { db } = stores;
  const { results } = await db
    .prepare(
      `SELECT id, memo_id, destination_name, attempts FROM memo_delivery
       WHERE origin = 'SERVER' AND status = 'PENDING' AND (next_at IS NULL OR next_at <= ?) ORDER BY rowid LIMIT ${BATCH}`,
    )
    .bind(now)
    .all<PendingRow>();
  let sent = 0;
  for (const row of results) {
    // ほかの実行が同じ行を拾っていたら譲る。
    const claimed = await db
      .prepare("UPDATE memo_delivery SET next_at = ? WHERE id = ? AND status = 'PENDING' AND (next_at IS NULL OR next_at <= ?)")
      .bind(now + LEASE_MS, row.id, now)
      .run();
    if (claimed.meta.changes !== 1) continue;
    const result = await sendOne(stores, forwarder, row);
    const attempts = row.attempts + 1;
    const final = result.kind === "retry" && attempts > MAX_RETRIES ? { kind: "failed" as const, reason: result.reason } : result;
    const status = final.kind === "sent" ? "SENT" : final.kind === "failed" ? "FAILED" : "PENDING";
    const reason = final.kind === "sent" ? null : final.reason;
    await db.batch([
      db.prepare("UPDATE memo_counter SET value = value + 1 WHERE name = 'rev'"),
      db
        .prepare("UPDATE memo_delivery SET status = ?, last_error = ?, sent_at = ?, attempts = ?, next_at = ? WHERE id = ?")
        .bind(status, reason, final.kind === "sent" ? now : null, attempts, final.kind === "retry" ? now + retryDelayMs(attempts) : null, row.id),
      db.prepare("UPDATE memo SET rev = (SELECT value FROM memo_counter WHERE name = 'rev') WHERE id = ?").bind(row.memo_id),
    ]);
    if (final.kind === "sent") sent++;
  }
  return sent;
}

async function sendOne(stores: Stores, forwarder: Forwarder, row: PendingRow): Promise<Result> {
  const destination = forwarder.config.destinations.find((d) => d.name === row.destination_name);
  if (!destination) return { kind: "failed", reason: "転送先が設定から外された" };
  const memo = await getMemo(stores.db, row.memo_id);
  if (!memo || memo.deletedAt != null) return { kind: "failed", reason: "メモが削除された" };
  try {
    switch (destination.type) {
      case "webhook":
        return await sendWebhook(stores, forwarder.fetch, destination, memo, row.id);
      case "todoist":
        return await sendTodoist(forwarder.fetch, destination, memo);
      case "notion":
        return await sendNotion(forwarder.fetch, destination, memo);
    }
  } catch (e) {
    return { kind: "retry", reason: `通信に失敗: ${e instanceof Error ? e.message : String(e)}` };
  }
}

/** HTTP の状態から、送れたか、送り直すか、あきらめるかを決める。 */
export function classify(status: number, hint = ""): Result {
  if (status >= 200 && status < 300) return { kind: "sent" };
  if (status === 408 || status === 429 || status >= 500) return { kind: "retry", reason: `HTTP ${status}` };
  return { kind: "failed", reason: `HTTP ${status}${hint}` };
}

function base64(bytes: Uint8Array): string {
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

/** Webhook に送る JSON（以前の端末と同じ形）。 */
export async function webhookPayload({ files }: Stores, memo: MemoDto): Promise<Record<string, unknown> | string> {
  const stored = memo.attachments.filter((a) => a.stored);
  const total = stored.reduce((sum, a) => sum + a.sizeBytes, 0);
  if (total > WEBHOOK_MAX_BYTES) return "添付の合計が10MBを超えている";
  const attachments = [];
  for (const a of stored) {
    const object = await files.get(a.id);
    if (!object) return `添付「${a.fileName}」の実体が無い`;
    attachments.push({ fileName: a.fileName, mimeType: a.mimeType, contentBase64: base64(new Uint8Array(await object.arrayBuffer())) });
  }
  return {
    id: memo.id,
    text: memo.body,
    urls: extractUrls(memo.body),
    createdAt: new Date(memo.createdAt).toISOString(),
    entryPoint: memo.entryPoint,
    sourceApp: memo.sourceApp,
    tags: memo.tags,
    attachments,
  };
}

async function sendWebhook(stores: Stores, fetcher: typeof fetch, d: WebhookDestination, memo: MemoDto, key: string): Promise<Result> {
  const payload = await webhookPayload(stores, memo);
  if (typeof payload === "string") return { kind: "failed", reason: payload };
  const res = await fetcher(d.url, {
    method: "POST",
    headers: { ...d.headers, "content-type": "application/json", "Idempotency-Key": key },
    body: JSON.stringify(payload),
  });
  await res.body?.cancel();
  return classify(res.status);
}

const TODOIST_TASKS = "https://api.todoist.com/api/v1/tasks";
const TODOIST_MAX = 500;

function firstLine(memo: MemoDto): string {
  const line = memo.body
    .split("\n")
    .map((l) => l.trim())
    .find((l) => l.length > 0);
  return line ?? memo.attachments[0]?.fileName ?? "（本文なし）";
}

function cut(text: string, max: number): string {
  return [...text].slice(0, max).join("");
}

export function todoistTask(d: TodoistDestination, memo: MemoDto): Record<string, unknown> {
  const content = cut(firstLine(memo), TODOIST_MAX);
  const rest = memo.body.trim() === content ? "" : memo.body.trim();
  const note = memo.attachments.length > 0 ? `添付 ${memo.attachments.length}件は Jottoss にある。` : "";
  return {
    content,
    description: [rest, note].filter(Boolean).join("\n\n"),
    ...(d.projectId ? { project_id: d.projectId } : {}),
    ...(d.sectionId ? { section_id: d.sectionId } : {}),
    ...(d.labels && d.labels.length > 0 ? { labels: d.labels } : {}),
    priority: d.priority ?? 1,
  };
}

async function sendTodoist(fetcher: typeof fetch, d: TodoistDestination, memo: MemoDto): Promise<Result> {
  const res = await fetcher(TODOIST_TASKS, {
    method: "POST",
    headers: { authorization: `Bearer ${d.token}`, "content-type": "application/json" },
    body: JSON.stringify(todoistTask(d, memo)),
  });
  await res.body?.cancel();
  const hint = res.status === 401 || res.status === 403 ? "（トークンが正しくない）" : res.status === 400 || res.status === 404 ? "（プロジェクトかセクションの id が正しくない）" : "";
  return classify(res.status, hint);
}

const NOTION = "https://api.notion.com/v1";
const NOTION_VERSION = "2025-09-03";
const NOTION_TEXT_MAX = 2000;
const NOTION_BLOCKS_MAX = 100;

const paragraph = (text: string) => ({
  object: "block",
  type: "paragraph",
  paragraph: { rich_text: [{ type: "text", text: { content: text } }] },
});

/** 本文を段落のブロックにする。添付は送らず、Jottoss にあることを書き添える。 */
export function notionBlocks(memo: MemoDto): Record<string, unknown>[] {
  const lines = memo.body.split("\n");
  const blocks = lines.flatMap((line) => {
    const chars = [...line];
    if (chars.length === 0) return [paragraph("")];
    const parts = [];
    for (let i = 0; i < chars.length; i += NOTION_TEXT_MAX) parts.push(paragraph(chars.slice(i, i + NOTION_TEXT_MAX).join("")));
    return parts;
  });
  if (memo.attachments.length > 0) blocks.push(paragraph(`添付 ${memo.attachments.length}件は Jottoss にある。`));
  return blocks.slice(0, NOTION_BLOCKS_MAX);
}

async function sendNotion(fetcher: typeof fetch, d: NotionDestination, memo: MemoDto): Promise<Result> {
  const headers = { authorization: `Bearer ${d.token}`, "content-type": "application/json", "Notion-Version": NOTION_VERSION };
  const children = notionBlocks(memo);
  const res =
    d.target === "page"
      ? await fetcher(`${NOTION}/blocks/${d.targetId}/children`, { method: "PATCH", headers, body: JSON.stringify({ children }) })
      : await fetcher(`${NOTION}/pages`, {
          method: "POST",
          headers,
          body: JSON.stringify({
            parent: { type: "data_source_id", data_source_id: d.targetId },
            properties: { [d.titleProperty ?? "Name"]: { title: [{ type: "text", text: { content: cut(firstLine(memo), NOTION_TEXT_MAX) } }] } },
            children,
          }),
        });
  await res.body?.cancel();
  const hint = res.status === 401 || res.status === 403 ? "（トークンが正しくないか、ページが連携に共有されていない）" : res.status === 404 ? "（送り先の id が正しくないか、連携に共有されていない）" : "";
  return classify(res.status, hint);
}

/** 振り分けて送る。設定が読めないときは、何もせずに理由を記録する。 */
export async function runForwarding(stores: Stores, forwarder: Forwarder | null, now: number): Promise<void> {
  if (!forwarder) return;
  await routeChanged(stores, forwarder.config, now);
  await sendPending(stores, forwarder, now);
}

/** 環境変数から転送の設定を作る。無いか読めなければ null（読めないときはログに残す）。 */
export function forwarderFromEnv(env: Env, fetcher: typeof fetch = (input, init) => fetch(input, init)): Forwarder | null {
  try {
    const config = parseForwarding(env.FORWARDING);
    return config ? { config, fetch: fetcher } : null;
  } catch (e) {
    console.error(`FORWARDING を読めない: ${e instanceof Error ? e.message : String(e)}`);
    return null;
  }
}
