import { newId } from "./domain/id";
import {
  planMove,
  type Actor,
  type Move,
  type Mover,
  type Task,
  type TaskFields,
  type TaskStatus,
} from "./domain/task";

export type TaskEvent = { task_id: string; at: string } & (
  | { kind: "created" }
  | { kind: "edited" }
  | { kind: "status_changed"; from: TaskStatus; to: TaskStatus; actor: Actor }
  | { kind: "presented"; review_week: string }
);

/** 追記を効かせる条件。SQL の WHERE 句とその値。 */
export type Guard = { where: string; params: string[] };

/**
 * task_event への追記。状態を変える書き込みと同じ batch に入れる。
 * guard を渡すと、その条件を満たすときだけ追記する。
 */
export function eventStatement(db: D1Database, e: TaskEvent, guard: Guard = { where: "1", params: [] }) {
  const from = e.kind === "status_changed" ? e.from : null;
  const to = e.kind === "status_changed" ? e.to : e.kind === "created" ? "active" : null;
  const actor = e.kind === "status_changed" ? e.actor : "user";
  const week = e.kind === "presented" ? e.review_week : null;
  return db
    .prepare(
      `INSERT INTO task_event (id, task_id, kind, from_status, to_status, actor, review_week, at)
       SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE ${guard.where}`,
    )
    .bind(newId(new Date(e.at)), e.task_id, e.kind, from, to, actor, week, e.at, ...guard.params);
}

/**
 * 状態の変更とその status_changed イベント。この順で batch に入れる。
 * どちらも「まだ遷移元の状態にある」ときだけ効くので、二重に実行しても結果は変わらない。
 * last_touched_at は本人の操作でだけ進め、Cron では動かさない。
 */
export function moveStatements(db: D1Database, move: Move, now: Date): [D1PreparedStatement, D1PreparedStatement] {
  const at = now.toISOString();
  const event: TaskEvent = { kind: "status_changed", task_id: move.task_id, from: move.from, to: move.to, actor: move.actor, at };
  return [
    eventStatement(db, event, {
      where: "EXISTS (SELECT 1 FROM task WHERE id = ? AND status = ?)",
      params: [move.task_id, move.from],
    }),
    db
      .prepare(
        "UPDATE task SET status = ?, last_touched_at = COALESCE(?, last_touched_at), updated_at = ? WHERE id = ? AND status = ?",
      )
      .bind(move.to, move.actor === "user" ? at : null, at, move.task_id, move.from),
  ];
}

export async function createTask(db: D1Database, fields: TaskFields, now: Date): Promise<Task> {
  const at = now.toISOString();
  const task: Task = { id: newId(now), ...fields, status: "active", last_touched_at: at, created_at: at, updated_at: at };
  await db.batch([
    db
      .prepare(
        "INSERT INTO task (id, title, memo, status, hard_due, soft_target, last_touched_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      )
      .bind(task.id, task.title, task.memo, task.status, task.hard_due, task.soft_target, at, at, at),
    eventStatement(db, { kind: "created", task_id: task.id, at }),
  ]);
  return task;
}

/** status が null なら全状態を対象にする。q はタイトルの部分一致で、英字の大小は区別しない。 */
export type ListFilter = { status: TaskStatus | null; q: string | null };

export async function listTasks(db: D1Database, filter: ListFilter): Promise<Task[]> {
  const where = ["1 = 1"];
  const params: string[] = [];
  if (filter.status) {
    where.push("status = ?");
    params.push(filter.status);
  }
  if (filter.q) {
    where.push("instr(lower(title), lower(?)) > 0");
    params.push(filter.q);
  }
  const { results } = await db
    .prepare(`SELECT * FROM task WHERE ${where.join(" AND ")} ORDER BY created_at DESC, id DESC`)
    .bind(...params)
    .all<Task>();
  return results;
}

export async function countTasks(db: D1Database, status: TaskStatus): Promise<number> {
  const row = await db.prepare("SELECT count(*) AS n FROM task WHERE status = ?").bind(status).first<{ n: number }>();
  return row?.n ?? 0;
}

export async function getTask(db: D1Database, id: string): Promise<Task | null> {
  return db.prepare("SELECT * FROM task WHERE id = ?").bind(id).first<Task>();
}

export type TaskChange = { fields: Partial<TaskFields>; status?: TaskStatus };

/**
 * 本人による編集と状態の変更を1つの batch で書く。
 * 遷移表に無い状態の変更と、書く直前に別の変更で状態が変わっていた場合は null を返す。
 */
export async function updateTask(
  db: D1Database,
  task: Task,
  change: TaskChange,
  by: Exclude<Mover, "cron">,
  now: Date,
): Promise<Task | null> {
  const at = now.toISOString();
  const statements: D1PreparedStatement[] = [];
  const columns = Object.keys(change.fields) as (keyof TaskFields)[];
  if (columns.length > 0) {
    statements.push(
      db
        .prepare(`UPDATE task SET ${columns.map((c) => `${c} = ?`).join(", ")}, last_touched_at = ?, updated_at = ? WHERE id = ?`)
        .bind(...columns.map((c) => change.fields[c] ?? null), at, at, task.id),
      eventStatement(db, { kind: "edited", task_id: task.id, at }),
    );
  }
  if (change.status !== undefined) {
    const move = planMove(by, task, change.status);
    if (!move) return null;
    statements.push(...moveStatements(db, move, now));
  }
  const results = await db.batch(statements);
  if (change.status !== undefined && results.at(-1)?.meta.changes === 0) return null;
  return getTask(db, task.id);
}
