import { newId } from "./domain/id";
import {
  planMove,
  type Actor,
  type Move,
  type Mover,
  type Operator,
  type Task,
  type TaskFields,
  type TaskStatus,
} from "./domain/task";
import { acceptStatement, dismissStatements, retagStatements, suggestStatements, sweepStatement, tagsColumn } from "./tags";

export type TaskEvent = { task_id: string; at: string; actor: Actor } & (
  | { kind: "created" }
  | { kind: "edited" }
  | { kind: "status_changed"; from: TaskStatus; to: TaskStatus }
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
  const week = e.kind === "presented" ? e.review_week : null;
  return db
    .prepare(
      `INSERT INTO task_event (id, task_id, kind, from_status, to_status, actor, review_week, at)
       SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE ${guard.where}`,
    )
    .bind(newId(new Date(e.at)), e.task_id, e.kind, from, to, e.actor, week, e.at, ...guard.params);
}

/**
 * 状態の変更とその status_changed イベント。この順で batch に入れる。
 * どちらも「まだ遷移元の状態にある」ときだけ効くので、二重に実行しても結果は変わらない。
 * last_touched_at は本人の操作でだけ進め、Cron では動かさない。
 * Claude の操作では、active に戻したときだけ進める。進めないと翌日の寝かせ処理ですぐ寝かせに戻るためである。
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
      .bind(move.to, touches(move) ? at : null, at, move.task_id, move.from),
  ];
}

function touches(move: Move): boolean {
  return move.actor === "user" || (move.actor === "claude" && move.to === "active");
}

/** タスクを読む SELECT。tags と suggested_tags はタグの名前の JSON 配列で、toTask で配列に直す。 */
export const TASK_COLUMNS = `task.*, ${tagsColumn("task")} AS tags, ${tagsColumn("task", "suggested")} AS suggested_tags`;

type TagLists = "tags" | "suggested_tags";
export type TaskRow = Omit<Task, TagLists> & Record<TagLists, string>;

export function toTask<R extends TaskRow>(row: R): Omit<R, TagLists> & Record<TagLists, string[]> {
  return { ...row, tags: JSON.parse(row.tags) as string[], suggested_tags: JSON.parse(row.suggested_tags) as string[] };
}

/**
 * id は端末が決めたものを使える。送り直しで同じタスクを2件作らないためである。
 * sourceMemoId は「ToDoにする」で作ったときの元のメモ。
 * Claude が作ったタスクも、作った時刻を last_touched_at にする。
 */
export async function createTask(
  db: D1Database,
  fields: TaskFields,
  tags: string[],
  now: Date,
  id = newId(now),
  sourceMemoId: string | null = null,
  operator: Operator = "user",
): Promise<Task> {
  const at = now.toISOString();
  await db.batch([
    db
      .prepare(
        "INSERT INTO task (id, title, memo, status, hard_due, soft_target, project_id, source_memo_id, last_touched_at, created_at, updated_at) VALUES (?, ?, ?, 'active', ?, ?, ?, ?, ?, ?, ?)",
      )
      .bind(id, fields.title, fields.memo, fields.hard_due, fields.soft_target, fields.project_id, sourceMemoId, at, at, at),
    eventStatement(db, { kind: "created", task_id: id, at, actor: operator }),
    ...retagStatements(db, "task", id, tags, now),
  ]);
  return (await getTask(db, id))!;
}

/** メモから「ToDoにする」で作ったタスク。無ければ null。 */
/** メモの id から、そのメモから作ったタスクの id を引く。タスクの無いメモは入らない。 */
export async function taskIdsFromMemos(db: D1Database, memoIds: string[]): Promise<Record<string, string>> {
  if (memoIds.length === 0) return {};
  // 引数の数の上限（D1 は100）に掛からないよう、id の一覧は JSON の1つの値で渡す。
  const { results } = await db
    .prepare(
      `SELECT source_memo_id AS memo_id, id FROM task
       WHERE source_memo_id IN (SELECT value FROM json_each(?))
       ORDER BY created_at DESC`,
    )
    .bind(JSON.stringify(memoIds))
    .all<{ memo_id: string; id: string }>();
  // 同じメモから作ったタスクは1つだけだが、古いものを優先するため新しい順に読んで上書きする。
  return Object.fromEntries(results.map((r) => [r.memo_id, r.id]));
}

export async function findTaskFromMemo(db: D1Database, memoId: string): Promise<Task | null> {
  const id = await db.prepare("SELECT id FROM task WHERE source_memo_id = ? ORDER BY created_at LIMIT 1").bind(memoId).first<string>("id");
  return id ? getTask(db, id) : null;
}

/**
 * タスクを跡形なく消す。イベント・タグ・カレンダーの記録も消す。メモに戻すときだけ使う。
 * カレンダーの予定は、呼ぶ側が先に Google から消しておく。
 */
export async function deleteTask(db: D1Database, id: string): Promise<void> {
  await db.batch([
    db.prepare("DELETE FROM task_tag WHERE task_id = ?").bind(id),
    db.prepare("DELETE FROM task_event WHERE task_id = ?").bind(id),
    db.prepare("DELETE FROM calendar_link WHERE task_id = ?").bind(id),
    db.prepare("DELETE FROM task WHERE id = ?").bind(id),
    sweepStatement(db),
  ]);
}

/**
 * status が null なら全状態を対象にする。q はタイトルの部分一致で、英字の大小は区別しない。
 * project は id か、未分類を指す "none"。tag はタグの名前。suggested は承認待ちの提案があるタスクだけにする。
 */
export type ListFilter = {
  status: TaskStatus | null;
  q: string | null;
  project: string | null;
  tag: string | null;
  suggested: boolean;
};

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
  if (filter.project === "none") {
    where.push("project_id IS NULL");
  } else if (filter.project) {
    where.push("project_id = ?");
    params.push(filter.project);
  }
  if (filter.tag) {
    where.push(
      "EXISTS (SELECT 1 FROM task_tag l JOIN tag ON tag.id = l.tag_id WHERE l.task_id = task.id AND l.state = 'confirmed' AND tag.name = ?)",
    );
    params.push(filter.tag);
  }
  if (filter.suggested) {
    where.push("EXISTS (SELECT 1 FROM task_tag l WHERE l.task_id = task.id AND l.state = 'suggested')");
  }
  const { results } = await db
    .prepare(`SELECT ${TASK_COLUMNS} FROM task WHERE ${where.join(" AND ")} ORDER BY created_at DESC, id DESC`)
    .bind(...params)
    .all<TaskRow>();
  return results.map(toTask);
}

export async function countTasks(db: D1Database, status: TaskStatus): Promise<number> {
  const row = await db.prepare("SELECT count(*) AS n FROM task WHERE status = ?").bind(status).first<{ n: number }>();
  return row?.n ?? 0;
}

export async function getTask(db: D1Database, id: string): Promise<Task | null> {
  const row = await db.prepare(`SELECT ${TASK_COLUMNS} FROM task WHERE id = ?`).bind(id).first<TaskRow>();
  return row && toTask(row);
}

/** tags を渡すと、本人が付けたタグをその集合に置き換える。 */
export type TaskChange = { fields: Partial<TaskFields>; tags?: string[]; status?: TaskStatus };

/**
 * 本人か Claude による編集と状態の変更を1つの batch で書く。
 * Claude の編集では last_touched_at を進めない。
 * 遷移表に無い状態の変更と、書く直前に別の変更で状態が変わっていた場合は null を返す。
 */
export async function updateTask(
  db: D1Database,
  task: Task,
  change: TaskChange,
  by: Exclude<Mover, "cron">,
  now: Date,
  operator: Operator = "user",
): Promise<Task | null> {
  const at = now.toISOString();
  const statements: D1PreparedStatement[] = [];
  const columns = Object.keys(change.fields) as (keyof TaskFields)[];
  if (columns.length > 0 || change.tags) {
    const touched = operator === "user" ? "last_touched_at = ?, " : "";
    statements.push(
      db
        .prepare(`UPDATE task SET ${columns.map((c) => `${c} = ?, `).join("")}${touched}updated_at = ? WHERE id = ?`)
        .bind(...columns.map((c) => change.fields[c] ?? null), ...(touched ? [at] : []), at, task.id),
      eventStatement(db, { kind: "edited", task_id: task.id, at, actor: operator }),
      ...(change.tags ? retagStatements(db, "task", task.id, change.tags, now) : []),
    );
  }
  if (change.status !== undefined) {
    const move = planMove(by, task, change.status, operator);
    if (!move) return null;
    statements.push(...moveStatements(db, move, now));
  }
  const results = await db.batch(statements);
  if (change.status !== undefined && results.at(-1)?.meta.changes === 0) return null;
  return getTask(db, task.id);
}

/** 承認待ちの提案を置き換える。本人の操作ではないので、イベントも last_touched_at も書かない。 */
export async function suggestTags(db: D1Database, task: Task, names: string[], now: Date): Promise<Task> {
  await db.batch(suggestStatements(db, task.id, names, now));
  return (await getTask(db, task.id))!;
}

/**
 * 提案を1つ承認するか断る。その名前の提案が無ければ null を返す。
 * 承認はタグを付けるのと同じ本人の操作なので、last_touched_at を進めて edited を記録する。断るのは操作に数えない。
 */
export async function resolveSuggestion(
  db: D1Database,
  task: Task,
  name: string,
  action: "accept" | "dismiss",
  now: Date,
): Promise<Task | null> {
  if (!task.suggested_tags.includes(name)) return null;
  const at = now.toISOString();
  await db.batch(
    action === "accept"
      ? [
          acceptStatement(db, task.id, name),
          db.prepare("UPDATE task SET last_touched_at = ?, updated_at = ? WHERE id = ?").bind(at, at, task.id),
          eventStatement(db, { kind: "edited", task_id: task.id, at, actor: "user" }),
        ]
      : dismissStatements(db, task.id, name),
  );
  return getTask(db, task.id);
}
