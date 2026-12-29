import type { Task } from "./domain/task";

/** カレンダーに置く終日の予定。id は Google の予定の id で、タスクの id から決まる。 */
export type CalendarEntry = { id: string; taskId: string; summary: string; date: string };

/** 予定を書く先。置き直し（無ければ作る）と削除だけを使う。どちらも何度呼んでも結果は同じ。 */
export type Calendar = {
  put(entry: CalendarEntry): Promise<void>;
  remove(eventId: string): Promise<void>;
};

/**
 * Google の予定の id。使える文字は 0-9 と a-v なので、タスクの id（ULID）を16進にして頭に jt を付ける。
 * id がタスクから決まるので、書いた後に記録を残せずに終わっても、次の同期で同じ予定を置き直せる。
 */
export function eventIdFor(taskId: string): string {
  return `jt${[...new TextEncoder().encode(taskId)].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
}

/**
 * タスクがカレンダーにどう載るべきか。載せないなら null。
 * ハード期限のあるタスクだけを載せる。完了は印を付けて残し、捨てたタスクは消す。
 */
export function entryFor(task: Pick<Task, "id" | "title" | "status" | "hard_due">): CalendarEntry | null {
  if (!task.hard_due || task.status === "dropped") return null;
  const summary = task.status === "done" ? `✓ ${task.title}` : task.title;
  return { id: eventIdFor(task.id), taskId: task.id, summary, date: task.hard_due };
}

type Row = Pick<Task, "id" | "title" | "status" | "hard_due"> & { fingerprint: string | null };

const SELECT = `SELECT task.id, task.title, task.status, task.hard_due, calendar_link.fingerprint
  FROM task LEFT JOIN calendar_link ON calendar_link.task_id = task.id`;

/** 1件を同期する。Google に書いたら true、書く必要が無ければ false を返す。失敗は例外になる。 */
async function syncRow(db: D1Database, calendar: Calendar, row: Row, now: Date): Promise<boolean> {
  const entry = entryFor(row);
  if (!entry) {
    if (row.fingerprint === null) return false;
    await calendar.remove(eventIdFor(row.id));
    await db.prepare("DELETE FROM calendar_link WHERE task_id = ?").bind(row.id).run();
    return true;
  }
  const fingerprint = JSON.stringify([entry.summary, entry.date]);
  if (fingerprint === row.fingerprint) return false;
  await calendar.put(entry);
  const { meta } = await db
    .prepare(
      `INSERT INTO calendar_link (task_id, google_event_id, fingerprint, synced_at)
       SELECT ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM task WHERE id = ?)
       ON CONFLICT (task_id) DO UPDATE SET fingerprint = excluded.fingerprint, synced_at = excluded.synced_at`,
    )
    .bind(row.id, entry.id, fingerprint, now.toISOString(), row.id)
    .run();
  // 書いている間にタスクが消えていたら（繰り返しの完了の取り消しなど）、置いた予定も消す。残すと誰も消さない。
  if (meta.changes === 0) await calendar.remove(entry.id);
  return true;
}

/**
 * タスクを書き換えた後に、応答を返してから呼ぶ。失敗してもログに残すだけにする。
 * 取りこぼした分は、毎日の syncAll が拾う。
 */
export async function syncTask(db: D1Database, calendar: Calendar, taskId: string, now: Date): Promise<void> {
  try {
    const row = await db.prepare(`${SELECT} WHERE task.id = ?`).bind(taskId).first<Row>();
    if (row) await syncRow(db, calendar, row, now);
  } catch (error) {
    console.error(`カレンダーの同期に失敗した: ${taskId}`, error);
  }
}

export type SyncResult = { written: number; failed: number };

/** 期限のあるタスクと、予定を置いたタスクをすべて見直す。1件の失敗で止めない。 */
export async function syncAll(db: D1Database, calendar: Calendar, now: Date): Promise<SyncResult> {
  const { results } = await db
    .prepare(`${SELECT} WHERE task.hard_due IS NOT NULL OR calendar_link.task_id IS NOT NULL ORDER BY task.id`)
    .all<Row>();
  const result: SyncResult = { written: 0, failed: 0 };
  for (const row of results) {
    try {
      if (await syncRow(db, calendar, row, now)) result.written++;
    } catch (error) {
      result.failed++;
      console.error(`カレンダーの同期に失敗した: ${row.id}`, error);
    }
  }
  return result;
}
