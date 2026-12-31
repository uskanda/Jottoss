import { tokyoDate } from "./domain/time";

// 書き出しと、毎日のバックアップ。決まりは plans/export-backup/decisions.md にある。
// 書き出すのは D1 の行である。添付・メディアの実体は元から R2 にあるので、写さない。

/**
 * 書き出す表。通知の購読（端末ごとの鍵）、X のキャッシュ、同期のための消した印は入れない。
 * 表を足したら、ここにも足す。
 */
export const EXPORT_TABLES = [
  "task",
  "task_event",
  "project",
  "tag",
  "task_tag",
  "project_tag",
  "calendar_link",
  "memo",
  "memo_attachment",
  "memo_delivery",
  "memo_tag",
  "media",
  "media_tag",
  "bookmark",
  "bookmark_tag",
] as const;

type Row = Record<string, unknown>;

export type Export = {
  format: "jottoss-export";
  /** 形を変えたら上げる。 */
  version: 1;
  exported_at: string;
  /** 表の名前から、その表の行。列は D1 のまま。 */
  tables: Record<(typeof EXPORT_TABLES)[number], Row[]>;
};

/** 全部の表を1回の batch で読む。途中の書き込みで表のあいだが食い違わない。 */
export async function exportAll(db: D1Database, now: Date): Promise<Export> {
  const results = await db.batch<Row>(EXPORT_TABLES.map((table) => db.prepare(`SELECT * FROM ${table} ORDER BY rowid`)));
  const tables = Object.fromEntries(EXPORT_TABLES.map((table, i) => [table, results[i]!.results])) as Export["tables"];
  return { format: "jottoss-export", version: 1, exported_at: now.toISOString(), tables };
}

/**
 * バックアップを動かす Cron。毎日 02:30 (Asia/Tokyo)。wrangler.toml の triggers と同じ文字列にする。
 * 毎日の処理（03:00）とは別の回にする。無料プランの CPU 時間の上限で止められても、寝かせ処理を巻き込まない。
 */
export const BACKUP_CRON = "30 17 * * *";

const BACKUP_PREFIX = "backups/";
/** 残す世代の数。毎日1つなので、30日分になる。 */
export const BACKUP_KEEP = 30;

const backupKey = (date: string) => `${BACKUP_PREFIX}jottoss-${date}.json`;

export type Backup = { date: string; size_bytes: number };

/**
 * 書き出しを R2 に東京の日付の名前で置き、新しい BACKUP_KEEP 個より古いものを消す。
 * 同じ日に何度動かしても、その日の1つを置き換えるだけである。
 */
export async function runBackup(db: D1Database, files: R2Bucket, now: Date): Promise<Backup> {
  const date = tokyoDate(now);
  const body = JSON.stringify(await exportAll(db, now));
  await files.put(backupKey(date), body, { httpMetadata: { contentType: "application/json" } });
  const old = (await listBackups(files)).slice(BACKUP_KEEP).map((b) => backupKey(b.date));
  // R2 は1回に1000個まで消せる。
  for (let i = 0; i < old.length; i += 1000) await files.delete(old.slice(i, i + 1000));
  return { date, size_bytes: new TextEncoder().encode(body).byteLength };
}

/** 置いてあるバックアップ。新しい順。 */
export async function listBackups(files: R2Bucket): Promise<Backup[]> {
  const backups: Backup[] = [];
  let cursor: string | undefined;
  do {
    const page = await files.list({ prefix: BACKUP_PREFIX, cursor });
    for (const object of page.objects) {
      const date = /^jottoss-(\d{4}-\d{2}-\d{2})\.json$/.exec(object.key.slice(BACKUP_PREFIX.length))?.[1];
      if (date) backups.push({ date, size_bytes: object.size });
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return backups.sort((a, b) => (a.date < b.date ? 1 : -1));
}

/** その日のバックアップの中身。無ければ null。 */
export async function readBackup(files: R2Bucket, date: string): Promise<ReadableStream | null> {
  return (await files.get(backupKey(date)))?.body ?? null;
}

export type BackupStatus = { latest: string | null; stale: boolean };

/**
 * いちばん新しいバックアップの日付と、それが古いかどうか。
 * 2日以上前のものしか無ければ古いとする。前の日のものは、その日の回がまだ動いていないだけなので古いとしない。
 */
export async function backupStatus(files: R2Bucket, now: Date): Promise<BackupStatus> {
  const latest = (await listBackups(files))[0]?.date ?? null;
  const limit = tokyoDate(new Date(now.getTime() - 2 * 24 * 60 * 60 * 1000));
  return { latest, stale: latest === null || latest <= limit };
}

/** 統計やレビューの応答に添える分。R2 を読めなくても、元の応答は返せるように、そのときは付けない。 */
export const backupNotice = (files: R2Bucket, now: Date): Promise<BackupStatus | undefined> =>
  backupStatus(files, now).catch(() => undefined);
