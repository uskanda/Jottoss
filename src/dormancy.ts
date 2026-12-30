import { planMove, type Task } from "./domain/task";
import { addDays, daysAgoBoundary, tokyoDate } from "./domain/time";
import { moveStatements } from "./tasks";

/**
 * 東京の日付で days 日以上触っていない active のタスクを寝かせへ移す。
 * ハード期限のあるタスクは移さない。寝かせると期限が近づいても戻らず、締切を過ぎるためである。
 * 繰り返しのタスクは、目安の日からも days 日以上たっているものだけを移す。出す前の回を寝かせないためである。
 * 今やるに出す日を決めたタスクは、その日から days 日以上たっているものだけを移す。
 * 同じ日に何度動かしても結果は変わらない。移した件数を返す。
 */
export async function runDormancy(db: D1Database, now: Date, days: number): Promise<number> {
  const { results } = await db
    .prepare(
      `SELECT id, status FROM task WHERE status = 'active' AND hard_due IS NULL AND last_touched_at < ?2
       AND (recurrence IS NULL OR soft_target IS NULL OR soft_target <= ?1)
       AND (show_from IS NULL OR show_from <= ?1)`,
    )
    .bind(addDays(tokyoDate(now), -days), daysAgoBoundary(now, days))
    .all<Pick<Task, "id" | "status">>();
  const moves = results.flatMap((task) => planMove("cron", task, "dormant") ?? []);
  if (moves.length === 0) return 0;
  await db.batch(moves.flatMap((move) => moveStatements(db, move, now)));
  return moves.length;
}
