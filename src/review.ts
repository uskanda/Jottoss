import { pickForReview, REPRESENT_AFTER_DAYS } from "./domain/review";
import type { Task } from "./domain/task";
import { daysAgoBoundary, isoWeek } from "./domain/time";
import { eventStatement } from "./tasks";

export type ReviewItem = Task & { reviewed: boolean };
export type WeeklyReview = { week: string; tasks: ReviewItem[] };

/**
 * 今週のレビュー対象を返す。その週に初めて呼ばれたときに対象を選び、presented イベントに記録する。
 * 2回目以降は記録した対象を返すので、乱数を使っても週の中で中身は変わらない。
 */
export async function weeklyReview(db: D1Database, now: Date, random: () => number): Promise<WeeklyReview> {
  const week = isoWeek(now);
  let tasks = await presentedIn(db, week);
  if (tasks.length === 0) {
    await present(db, week, now, random);
    tasks = await presentedIn(db, week);
  }
  return { week, tasks };
}

/** 候補は寝かせ・いつかのうち、過去28日間に提示していないタスク。古い順に並べて選ぶ。 */
async function present(db: D1Database, week: string, now: Date, random: () => number): Promise<void> {
  const { results } = await db
    .prepare(
      `SELECT id FROM task
       WHERE status IN ('dormant', 'someday')
         AND NOT EXISTS (SELECT 1 FROM task_event e WHERE e.task_id = task.id AND e.kind = 'presented' AND e.at >= ?)
       ORDER BY last_touched_at, created_at, id`,
    )
    .bind(daysAgoBoundary(now, REPRESENT_AFTER_DAYS))
    .all<{ id: string }>();
  const picked = pickForReview(results, random);
  if (picked.length === 0) return;
  const at = now.toISOString();
  // 同じ週の選択が同時に2つ走っても、先に書いたほうだけを残す。
  const firstSelection = {
    where: "NOT EXISTS (SELECT 1 FROM task_event WHERE kind = 'presented' AND review_week = ? AND at <> ?)",
    params: [week, at],
  };
  await db.batch(
    picked.map(({ id }) => eventStatement(db, { kind: "presented", task_id: id, review_week: week, at }, firstSelection)),
  );
}

/** その週に提示したタスク。提示の後に本人が状態を決めたものは reviewed になる。 */
async function presentedIn(db: D1Database, week: string): Promise<ReviewItem[]> {
  const { results } = await db
    .prepare(
      `SELECT task.*, EXISTS (
         SELECT 1 FROM task_event s
         WHERE s.task_id = task.id AND s.kind = 'status_changed' AND s.actor = 'user' AND s.at >= p.at
       ) AS reviewed
       FROM task_event p JOIN task ON task.id = p.task_id
       WHERE p.kind = 'presented' AND p.review_week = ?
       ORDER BY p.rowid`,
    )
    .bind(week)
    .all<Task & { reviewed: number }>();
  return results.map((row) => ({ ...row, reviewed: row.reviewed === 1 }));
}
