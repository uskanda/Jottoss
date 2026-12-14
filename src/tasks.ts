import { newId } from "./domain/id";
import type { Actor, Task, TaskFields, TaskStatus } from "./domain/task";

export type TaskEvent = { task_id: string; at: string } & (
  | { kind: "created" }
  | { kind: "edited" }
  | { kind: "status_changed"; from: TaskStatus; to: TaskStatus; actor: Actor }
  | { kind: "presented"; review_week: string }
);

// task_event への追記。状態を変える書き込みと同じ batch に入れる。
export function eventStatement(db: D1Database, e: TaskEvent): D1PreparedStatement {
  const from = e.kind === "status_changed" ? e.from : null;
  const to = e.kind === "status_changed" ? e.to : e.kind === "created" ? "active" : null;
  const actor = e.kind === "status_changed" ? e.actor : "user";
  const week = e.kind === "presented" ? e.review_week : null;
  return db
    .prepare(
      "INSERT INTO task_event (id, task_id, kind, from_status, to_status, actor, review_week, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(newId(new Date(e.at)), e.task_id, e.kind, from, to, actor, week, e.at);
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

export async function listTasks(db: D1Database, status: TaskStatus): Promise<Task[]> {
  const { results } = await db
    .prepare("SELECT * FROM task WHERE status = ? ORDER BY created_at DESC, id DESC")
    .bind(status)
    .all<Task>();
  return results;
}
