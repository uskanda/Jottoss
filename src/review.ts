import { pickForReview, REPRESENT_AFTER_DAYS, REVIEW_ACTIONS, type ReviewAction } from "./domain/review";
import type { Operator, Task } from "./domain/task";
import { daysAgoBoundary, isoWeek, isoWeekStart } from "./domain/time";
import { eventStatement, TASK_COLUMNS, toTask, updateTask, type TaskRow } from "./tasks";

export type ReviewItem = Task & { reviewed: boolean };
export type WeeklyReview = { week: string; tasks: ReviewItem[]; dropped_this_week: number };

/**
 * 今週のレビュー対象を返す。その週に初めて呼ばれたときに対象を選び、presented イベントに記録する。
 * 2回目以降は記録した対象を返すので、乱数を使っても週の中で中身は変わらない。
 */
export async function weeklyReview(
  db: D1Database,
  now: Date,
  random: () => number,
  operator: Operator = "user",
): Promise<WeeklyReview> {
  const week = isoWeek(now);
  let tasks = await presentedIn(db, week);
  if (tasks.length === 0) {
    await present(db, week, now, random, operator);
    tasks = await presentedIn(db, week);
  }
  return { week, tasks, dropped_this_week: await droppedThisWeek(db, now) };
}

/** 1件を仕分ける。仕分けられない状態なら null を返す。 */
export async function sortTask(db: D1Database, task: Task, action: ReviewAction, now: Date, operator: Operator = "user") {
  const updated = await updateTask(db, task, { fields: {}, status: REVIEW_ACTIONS[action] }, "review", now, operator);
  return updated && { task: updated.task, dropped_this_week: await droppedThisWeek(db, now) };
}

/** 今週（東京の ISO 週）に本人が捨てた件数。レビューに限らず数える。Claude が捨てたものは数えない。 */
async function droppedThisWeek(db: D1Database, now: Date): Promise<number> {
  const row = await db
    .prepare("SELECT count(*) AS n FROM task_event WHERE to_status = 'dropped' AND actor = 'user' AND at >= ?")
    .bind(isoWeekStart(now))
    .first<{ n: number }>();
  return row?.n ?? 0;
}

/**
 * 今週見直すものがあるか。まだ選んでいなければ候補があるか、選んだ後なら仕分けていないものが残っているかで決める。
 * 対象は選ばない。選ぶのは本人がレビューを開いたときである。
 */
export async function reviewPending(db: D1Database, now: Date): Promise<boolean> {
  const presented = await presentedIn(db, isoWeek(now));
  if (presented.length > 0) return presented.some((task) => !task.reviewed);
  return (await candidates(db, now)).length > 0;
}

async function candidates(db: D1Database, now: Date): Promise<{ id: string }[]> {
  const { results } = await db
    .prepare(
      `SELECT id FROM task
       WHERE status IN ('dormant', 'someday')
         AND NOT EXISTS (SELECT 1 FROM task_event e WHERE e.task_id = task.id AND e.kind = 'presented' AND e.at >= ?)
       ORDER BY last_touched_at, created_at, id`,
    )
    .bind(daysAgoBoundary(now, REPRESENT_AFTER_DAYS))
    .all<{ id: string }>();
  return results;
}

/** 候補は寝かせ・いつかのうち、過去28日間に提示していないタスク。古い順に並べて選ぶ。 */
async function present(db: D1Database, week: string, now: Date, random: () => number, operator: Operator): Promise<void> {
  const picked = pickForReview(await candidates(db, now), random);
  if (picked.length === 0) return;
  const at = now.toISOString();
  // 同じ週の選択が同時に2つ走っても、先に書いたほうだけを残す。
  const firstSelection = {
    where: "NOT EXISTS (SELECT 1 FROM task_event WHERE kind = 'presented' AND review_week = ? AND at <> ?)",
    params: [week, at],
  };
  await db.batch(
    picked.map(({ id }) => eventStatement(db, { kind: "presented", task_id: id, review_week: week, at, actor: operator }, firstSelection)),
  );
}

/** その週に提示したタスク。提示の後に本人か Claude が状態を決めたものは reviewed になる。 */
async function presentedIn(db: D1Database, week: string): Promise<ReviewItem[]> {
  const { results } = await db
    .prepare(
      `SELECT ${TASK_COLUMNS}, EXISTS (
         SELECT 1 FROM task_event s
         WHERE s.task_id = task.id AND s.kind = 'status_changed' AND s.actor IN ('user', 'claude') AND s.at >= p.at
       ) AS reviewed
       FROM task_event p JOIN task ON task.id = p.task_id
       WHERE p.kind = 'presented' AND p.review_week = ?
       ORDER BY p.rowid`,
    )
    .bind(week)
    .all<TaskRow & { reviewed: number }>();
  return results.map((row) => ({ ...toTask(row), reviewed: row.reviewed === 1 }));
}
