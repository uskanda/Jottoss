import { planMove, type Task } from "./domain/task";
import { daysAgoBoundary } from "./domain/time";
import { moveStatements } from "./tasks";

/**
 * 東京の日付で days 日以上触っていない active のタスクを寝かせへ移す。
 * 同じ日に何度動かしても結果は変わらない。移した件数を返す。
 */
export async function runDormancy(db: D1Database, now: Date, days: number): Promise<number> {
  const { results } = await db
    .prepare("SELECT id, status FROM task WHERE status = 'active' AND last_touched_at < ?")
    .bind(daysAgoBoundary(now, days))
    .all<Pick<Task, "id" | "status">>();
  const moves = results.flatMap((task) => planMove("cron", task, "dormant") ?? []);
  if (moves.length === 0) return 0;
  await db.batch(moves.flatMap((move) => moveStatements(db, move, now)));
  return moves.length;
}
