import type { Actor } from "./domain/task";
import { addDays, isoWeek, isoWeekStart, tokyoDate, tokyoDayStart } from "./domain/time";
import type { Changes } from "./tasks";

// 統計（/api/stats）と操作記録（/api/events）。どちらも task_event を読むだけである。
// 決まりは plans/stats-log/decisions.md にある。

const ACTORS = ["user", "claude", "cron"] as const satisfies readonly Actor[];
export const isActor = (value: unknown): value is Actor => ACTORS.includes(value as Actor);

/** 週ごとに数えるもの。 */
const COUNTERS = ["added", "done", "dropped", "dormant", "revived"] as const;
type Counter = (typeof COUNTERS)[number];

export type WeekStats = {
  /** 東京の ISO 週。例: 2026-W53 */
  week: string;
  /** その週の月曜（東京の日付）。 */
  start: string;
} & Record<Counter, Record<Actor, number>>;

export const MAX_WEEKS = 52;

/**
 * 今週から数えて weeks 週分の件数を、新しい週から返す。行為者（本人・Claude・毎日の処理）で分ける。
 * - added: 投入。繰り返しの次の回が自動でできた分は数えない。
 * - done・dropped: 完了・捨てた。後で取り消した（今やるに戻した）ものは数えない。
 * - dormant: 寝かせに落ちた。revived: 寝かせから今やるに戻した。
 * メモに戻して消したタスクは、出来事ごと消えているので数えない。
 */
export async function weeklyStats(db: D1Database, now: Date, weeks: number): Promise<WeekStats[]> {
  const thisMonday = tokyoDate(new Date(isoWeekStart(now)));
  const starts = Array.from({ length: weeks }, (_, i) => addDays(thisMonday, -7 * i));
  const stats = new Map<string, WeekStats>(
    starts.map((start) => {
      const zero = () => ({ user: 0, claude: 0, cron: 0 });
      const week = isoWeek(tokyoDayStart(start));
      return [week, { week, start, added: zero(), done: zero(), dropped: zero(), dormant: zero(), revived: zero() }];
    }),
  );
  const { results } = await db
    .prepare(
      `SELECT e.at, e.actor,
         CASE
           WHEN e.kind = 'created' THEN 'added'
           WHEN e.to_status = 'dormant' THEN 'dormant'
           WHEN e.from_status = 'dormant' AND e.to_status = 'active' THEN 'revived'
           ELSE e.to_status
         END AS counter
       FROM task_event e JOIN task ON task.id = e.task_id
       WHERE e.at >= ?
         AND (
           (e.kind = 'created' AND task.previous_task_id IS NULL)
           OR (e.kind = 'status_changed' AND e.to_status = 'dormant')
           OR (e.kind = 'status_changed' AND e.from_status = 'dormant' AND e.to_status = 'active')
           OR (e.kind = 'status_changed' AND e.to_status IN ('done', 'dropped') AND NOT EXISTS (
             SELECT 1 FROM task_event u
             WHERE u.task_id = e.task_id AND u.kind = 'status_changed' AND u.from_status = e.to_status AND u.at >= e.at AND u.id <> e.id
           ))
         )`,
    )
    .bind(tokyoDayStart(starts.at(-1)!).toISOString())
    .all<{ at: string; actor: Actor; counter: Counter }>();
  for (const row of results) {
    const week = stats.get(isoWeek(new Date(row.at)));
    if (week) week[row.counter][row.actor] += 1;
  }
  return [...stats.values()];
}

export type EventFilter = {
  actor: Actor | null;
  /** 東京の日付。その日を含む。 */
  since: string | null;
  until: string | null;
  taskId: string | null;
  limit: number;
};

export type LoggedEvent = {
  id: string;
  task_id: string;
  /** その出来事のタスクの、今のタイトル。 */
  title: string;
  kind: "created" | "edited" | "status_changed" | "presented";
  from_status: string | null;
  to_status: string | null;
  actor: Actor;
  review_week: string | null;
  /** 編集で変えた項目と前後の値。記録を始める前の編集と、編集でない出来事は null。 */
  changes: Changes | null;
  at: string;
};

export const MAX_EVENTS = 500;

/** 出来事を新しい順に返す。 */
export async function listEvents(db: D1Database, filter: EventFilter): Promise<LoggedEvent[]> {
  const where = ["1 = 1"];
  const params: (string | number)[] = [];
  if (filter.actor) {
    where.push("e.actor = ?");
    params.push(filter.actor);
  }
  if (filter.since) {
    where.push("e.at >= ?");
    params.push(tokyoDayStart(filter.since).toISOString());
  }
  if (filter.until) {
    where.push("e.at < ?");
    params.push(tokyoDayStart(addDays(filter.until, 1)).toISOString());
  }
  if (filter.taskId) {
    where.push("e.task_id = ?");
    params.push(filter.taskId);
  }
  const { results } = await db
    .prepare(
      `SELECT e.id, e.task_id, task.title, e.kind, e.from_status, e.to_status, e.actor, e.review_week, e.changes, e.at
       FROM task_event e JOIN task ON task.id = e.task_id
       WHERE ${where.join(" AND ")} ORDER BY e.at DESC, e.rowid DESC LIMIT ?`,
    )
    .bind(...params, filter.limit)
    .all<Omit<LoggedEvent, "changes"> & { changes: string | null }>();
  return results.map((row) => ({ ...row, changes: row.changes === null ? null : (JSON.parse(row.changes) as Changes) }));
}
