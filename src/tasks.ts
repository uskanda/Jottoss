import { uncheckAll } from "./domain/checklist";
import { suggestDate } from "./domain/dateword";
import { newId } from "./domain/id";
import type { DateSuggestion } from "./domain/dateword";
import { nextSchedule, recurrenceLabel, type Recurrence, type Schedule } from "./domain/recurrence";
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
import { addDays, tokyoDate } from "./domain/time";
import { acceptStatement, dismissStatements, retagStatements, suggestStatements, sweepStatement, tagsColumn } from "./tags";

export type TaskEvent = { task_id: string; at: string; actor: Actor } & (
  | { kind: "created" }
  | { kind: "edited"; changes?: Changes }
  | { kind: "status_changed"; from: TaskStatus; to: TaskStatus }
  | { kind: "presented"; review_week: string }
);

/** 編集で変えた項目と、その前後の値。項目は task の列の名前か tags。 */
export type Changes = Record<string, { from: unknown; to: unknown }>;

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
  const changes = e.kind === "edited" && e.changes && Object.keys(e.changes).length > 0 ? JSON.stringify(e.changes) : null;
  return db
    .prepare(
      `INSERT INTO task_event (id, task_id, kind, from_status, to_status, actor, review_week, changes, at)
       SELECT ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE ${guard.where}`,
    )
    .bind(newId(new Date(e.at)), e.task_id, e.kind, from, to, e.actor, week, changes, e.at, ...guard.params);
}

/** キーの順に関係なく、同じ値か。 */
function sameValue(a: unknown, b: unknown): boolean {
  const canon = (v: unknown): unknown =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([x], [y]) => (x < y ? -1 : 1)).map(([k, w]) => [k, canon(w)]))
      : v;
  return JSON.stringify(canon(a)) === JSON.stringify(canon(b));
}

/**
 * 編集で実際に変わった項目と、その前後の値。同じ値を書いただけの項目は入れない。
 * occurs_on は繰り返しの中の数え方で、本人が見る値ではないので入れない。
 */
function changesOf(task: Task, change: TaskChange): Changes {
  const after: Record<string, unknown> = { ...change.fields, ...change.schedule, ...(change.tags && { tags: [...change.tags].sort() }) };
  const before: Record<string, unknown> = { ...task, tags: [...task.tags].sort() };
  const changes: Changes = {};
  for (const [key, to] of Object.entries(after)) {
    if (key === "occurs_on" || to === undefined) continue;
    if (!sameValue(before[key] ?? null, to ?? null)) changes[key] = { from: before[key] ?? null, to: to ?? null };
  }
  return changes;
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

/** タスクを読む SELECT。tags・suggested_tags・recurrence・date_suggestion は JSON の文字列で、toTask で値に直す。 */
export const TASK_COLUMNS = `task.*, ${tagsColumn("task")} AS tags, ${tagsColumn("task", "suggested")} AS suggested_tags`;

type Encoded = "tags" | "suggested_tags" | "recurrence" | "recurrence_label" | "date_suggestion";
export type TaskRow = Omit<Task, Encoded> & { tags: string; suggested_tags: string; recurrence: string | null; date_suggestion: string | null };

export function toTask<R extends TaskRow>(row: R): Omit<R, Encoded> & Pick<Task, Encoded> {
  const recurrence = row.recurrence === null ? null : (JSON.parse(row.recurrence) as Recurrence);
  return {
    ...row,
    tags: JSON.parse(row.tags) as string[],
    suggested_tags: JSON.parse(row.suggested_tags) as string[],
    recurrence,
    recurrence_label: recurrence && recurrenceLabel(recurrence),
    date_suggestion: row.date_suggestion === null ? null : (JSON.parse(row.date_suggestion) as DateSuggestion),
  };
}

/** 繰り返しに関わる列を、task に書く値にする。 */
function scheduleColumns(s: Schedule): Record<keyof Schedule, string | null> {
  return {
    hard_due: s.hard_due,
    soft_target: s.soft_target,
    recurrence: s.recurrence && JSON.stringify(s.recurrence),
    occurs_on: s.occurs_on,
    show_from: s.show_from,
  };
}

/**
 * タイトルの日付の語から、期限か目安の候補を作る。日付か繰り返しのあるタスクには作らない。
 * 語は書いた日を基準に読むので、作ったときと、タイトルを直したときにだけ作る。
 */
function dateSuggestion(title: string, schedule: Pick<Schedule, "hard_due" | "soft_target" | "recurrence">, now: Date): string | null {
  if (schedule.hard_due || schedule.soft_target || schedule.recurrence) return null;
  const found = suggestDate(title, tokyoDate(now));
  return found && JSON.stringify(found);
}

/** task に1行を足す。guard を渡すと、その条件を満たすときだけ足す。 */
function insertTask(db: D1Database, columns: Record<string, string | null>, guard: Guard = { where: "1", params: [] }) {
  const names = Object.keys(columns);
  return db
    .prepare(`INSERT INTO task (${names.join(", ")}) SELECT ${names.map(() => "?").join(", ")} WHERE ${guard.where}`)
    .bind(...Object.values(columns), ...guard.params);
}

/**
 * id は端末が決めたものを使える。送り直しで同じタスクを2件作らないためである。
 * sourceMemoId は「ToDoにする」で作ったときの元のメモ。
 * Claude が作ったタスクも、作った時刻を last_touched_at にする。
 */
export async function createTask(
  db: D1Database,
  fields: Omit<TaskFields, keyof Schedule>,
  schedule: Schedule,
  tags: string[],
  now: Date,
  id = newId(now),
  sourceMemoId: string | null = null,
  operator: Operator = "user",
): Promise<Task> {
  const at = now.toISOString();
  await db.batch([
    insertTask(db, {
      id,
      title: fields.title,
      memo: fields.memo,
      status: "active",
      project_id: fields.project_id,
      source_memo_id: sourceMemoId,
      ...scheduleColumns(schedule),
      date_suggestion: dateSuggestion(fields.title, schedule, now),
      last_touched_at: at,
      created_at: at,
      updated_at: at,
    }),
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
  await db.batch([...deleteStatements(db, id), sweepStatement(db)]);
}

function deleteStatements(db: D1Database, id: string): D1PreparedStatement[] {
  return [
    db.prepare("DELETE FROM task_tag WHERE task_id = ?").bind(id),
    db.prepare("DELETE FROM task_event WHERE task_id = ?").bind(id),
    db.prepare("DELETE FROM calendar_link WHERE task_id = ?").bind(id),
    db.prepare("DELETE FROM task WHERE id = ?").bind(id),
  ];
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
  /** 出す日で絞る。shown は今やるに出ているもの、upcoming は出す前のものだけにする。 */
  timing: "shown" | "upcoming" | null;
  /** true なら、次の回ができた完了済みの回を除く。同じ名前の行が並ぶのを避けるため。 */
  latestOnly: boolean;
};

export async function listTasks(db: D1Database, filter: ListFilter, now: Date): Promise<Task[]> {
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
  if (filter.timing) {
    where.push(filter.timing === "shown" ? "(show_from IS NULL OR show_from <= ?)" : "show_from > ?");
    params.push(tokyoDate(now));
  }
  if (filter.latestOnly) {
    where.push("NOT (status = 'done' AND EXISTS (SELECT 1 FROM task n WHERE n.previous_task_id = task.id))");
  }
  const order = filter.timing === "upcoming" ? "show_from, id" : "created_at DESC, id DESC";
  const { results } = await db
    .prepare(`SELECT ${TASK_COLUMNS} FROM task WHERE ${where.join(" AND ")} ORDER BY ${order}`)
    .bind(...params)
    .all<TaskRow>();
  return results.map(toTask);
}

export async function countTasks(db: D1Database, status: TaskStatus): Promise<number> {
  const row = await db.prepare("SELECT count(*) AS n FROM task WHERE status = ?").bind(status).first<{ n: number }>();
  return row?.n ?? 0;
}

/** 今やるに出す日がまだ来ていないタスクの件数。 */
export async function countUpcoming(db: D1Database, now: Date): Promise<number> {
  const n = await db
    .prepare("SELECT count(*) AS n FROM task WHERE status = 'active' AND show_from > ?")
    .bind(tokyoDate(now))
    .first<number>("n");
  return n ?? 0;
}

export async function getTask(db: D1Database, id: string): Promise<Task | null> {
  const row = await db.prepare(`SELECT ${TASK_COLUMNS} FROM task WHERE id = ?`).bind(id).first<TaskRow>();
  return row && toTask(row);
}

/**
 * tags を渡すと、本人が付けたタグをその集合に置き換える。
 * schedule は、日付か繰り返しを変えたときの、変えた後の値（planSchedule が決める）。
 */
export type TaskChange = { fields: Partial<TaskFields>; schedule?: Schedule; tags?: string[]; status?: TaskStatus };

/** next は、繰り返しのタスクを完了にしてできた次の回。 */
export type TaskUpdate = { task: Task; next: Task | null };

/**
 * 完了したタスクから次の回を作る。done の行を書く前に、まだ完了していないときだけ効くようにする。
 * タグは、同じ batch で先に付け直したものを写す。メモ欄はチェックを外して写す。
 */
function nextTaskStatements(db: D1Database, task: Task, id: string, schedule: Schedule, now: Date, actor: Operator): D1PreparedStatement[] {
  const at = now.toISOString();
  const made: Guard = { where: "EXISTS (SELECT 1 FROM task WHERE id = ?)", params: [id] };
  return [
    insertTask(
      db,
      {
        id,
        title: task.title,
        // メモ欄のチェックリストは、次の回では外して始める。
        memo: task.memo && uncheckAll(task.memo),
        status: "active",
        project_id: task.project_id,
        previous_task_id: task.id,
        ...scheduleColumns(schedule),
        last_touched_at: at,
        created_at: at,
        updated_at: at,
      },
      { where: "EXISTS (SELECT 1 FROM task WHERE id = ? AND status = ?)", params: [task.id, task.status] },
    ),
    eventStatement(db, { kind: "created", task_id: id, at, actor }, made),
    db
      .prepare(
        `INSERT INTO task_tag (task_id, tag_id, state, source)
         SELECT ?, tag_id, state, source FROM task_tag WHERE task_id = ? AND state = 'confirmed' AND ${made.where}`,
      )
      .bind(id, task.id, ...made.params),
  ];
}

/**
 * 規則に合わせて日付を選ぶときの、最初の日。ふだんは今日である。
 * 前の回があれば、その回の日付と完了した日の両方より後にする。済ませた回をもう一度出さないためである。
 */
export async function earliestDate(db: D1Database, task: Task, now: Date): Promise<string> {
  const today = tokyoDate(now);
  if (!task.previous_task_id) return today;
  const occurred = await db.prepare("SELECT occurs_on FROM task WHERE id = ?").bind(task.previous_task_id).first<string>("occurs_on");
  // 次の回は、前の回を完了にしたときにできる。
  const after = [tokyoDate(new Date(task.created_at)), occurred ?? ""].sort().at(-1)!;
  return [today, addDays(after, 1)].sort().at(-1)!;
}

/** 完了を取り消すときに扱う次の回。untouched は、できてから何も変わっていないこと。無ければ null。 */
export async function findNextTask(db: D1Database, task: Task): Promise<{ id: string; untouched: boolean } | null> {
  const row = await db
    .prepare("SELECT id, status = 'active' AND updated_at = created_at AS untouched FROM task WHERE previous_task_id = ?")
    .bind(task.id)
    .first<{ id: string; untouched: number }>();
  return row && { id: row.id, untouched: row.untouched === 1 };
}

/**
 * 完了を取り消すとき、同じ繰り返しが2つに分かれないようにする。
 * 次の回に触っていなければ次の回を消し、触っていれば戻すタスクの繰り返しを外す。
 * 完了した後に繰り返しを外してあれば、続きは次の回だけが持つので、次の回を残す。
 */
async function rejoinStatements(db: D1Database, task: Task): Promise<D1PreparedStatement[]> {
  const next = await findNextTask(db, task);
  if (!next) return [];
  if (next.untouched && task.recurrence) return deleteStatements(db, next.id);
  return [
    db.prepare("UPDATE task SET recurrence = NULL, occurs_on = NULL, show_from = NULL WHERE id = ?").bind(task.id),
    // つながりも外す。残すと、戻したタスクにまた繰り返しを付けたとき、次の回を作れない。
    db.prepare("UPDATE task SET previous_task_id = NULL WHERE id = ?").bind(next.id),
  ];
}

/**
 * 本人か Claude による編集と状態の変更を1つの batch で書く。
 * Claude の編集では last_touched_at を進めない。
 * 繰り返しのタスクを完了にすると次の回を作り、完了を取り消すと次の回を片付ける。
 * 遷移表に無い状態の変更と、書く直前に別の変更で状態が変わっていた場合は null を返す。
 */
export async function updateTask(
  db: D1Database,
  task: Task,
  change: TaskChange,
  by: Exclude<Mover, "cron">,
  now: Date,
  operator: Operator = "user",
): Promise<TaskUpdate | null> {
  const at = now.toISOString();
  const statements: D1PreparedStatement[] = [];
  const values: Record<string, string | null> = { ...change.fields, ...(change.schedule && scheduleColumns(change.schedule)) };
  const edited = { ...task, ...change.fields, ...change.schedule };
  // 日付が付いたら候補は要らない。タイトルを直したら、その日を基準に読み直す。
  if (edited.hard_due || edited.soft_target) {
    if (task.date_suggestion) values.date_suggestion = null;
  } else if (edited.title !== task.title) {
    values.date_suggestion = dateSuggestion(edited.title, edited, now);
  }
  const columns = Object.keys(values);
  let nextId: string | null = null;
  if (columns.length > 0 || change.tags) {
    const touched = operator === "user" ? "last_touched_at = ?, " : "";
    statements.push(
      db
        .prepare(`UPDATE task SET ${columns.map((c) => `${c} = ?, `).join("")}${touched}updated_at = ? WHERE id = ?`)
        .bind(...columns.map((c) => values[c] ?? null), ...(touched ? [at] : []), at, task.id),
      eventStatement(db, { kind: "edited", task_id: task.id, at, actor: operator, changes: changesOf(task, change) }),
      ...(change.tags ? retagStatements(db, "task", task.id, change.tags, now) : []),
    );
  }
  if (change.status !== undefined) {
    const move = planMove(by, task, change.status, operator);
    if (!move) return null;
    if (move.to === "done") {
      const finished: Task = { ...task, ...change.fields, ...change.schedule };
      const schedule = nextSchedule(finished, tokyoDate(now));
      if (schedule) {
        nextId = newId(now);
        statements.push(...nextTaskStatements(db, finished, nextId, schedule, now, operator));
      }
    }
    if (move.from === "done") statements.push(...(await rejoinStatements(db, task)));
    statements.push(...moveStatements(db, move, now));
  }
  const results = await db.batch(statements);
  if (change.status !== undefined && results.at(-1)?.meta.changes === 0) return null;
  const [updated, next] = await Promise.all([getTask(db, task.id), nextId ? getTask(db, nextId) : null]);
  return updated && { task: updated, next };
}

/** 日付の候補を断る。本人の操作には数えないので、イベントも last_touched_at も書かない。 */
export async function dismissDateSuggestion(db: D1Database, task: Task): Promise<Task> {
  await db.prepare("UPDATE task SET date_suggestion = NULL WHERE id = ?").bind(task.id).run();
  return (await getTask(db, task.id))!;
}

/** 飛ばすときに動かす列。 */
const SKIP_COLUMNS = ["hard_due", "soft_target", "occurs_on", "show_from"] as const;

/** 日付を書き換え、その前後を edited の出来事に残す。本人の操作でだけ last_touched_at を進める。 */
function rescheduleStatements(
  db: D1Database,
  task: Task,
  to: Pick<Schedule, (typeof SKIP_COLUMNS)[number]>,
  memo: string | null,
  mark: string,
  now: Date,
  operator: Operator,
) {
  const at = now.toISOString();
  const changes: Changes = { [mark]: { from: task.occurs_on, to: to.occurs_on } };
  for (const key of SKIP_COLUMNS) if (task[key] !== to[key]) changes[key] = { from: task[key], to: to[key] };
  if (task.memo !== memo) changes.memo = { from: task.memo, to: memo };
  return [
    db
      .prepare(
        `UPDATE task SET ${SKIP_COLUMNS.map((c) => `${c} = ?, `).join("")}memo = ?, last_touched_at = COALESCE(?, last_touched_at), updated_at = ? WHERE id = ?`,
      )
      .bind(...SKIP_COLUMNS.map((c) => to[c]), memo, operator === "user" ? at : null, at, task.id),
    eventStatement(db, { kind: "edited", task_id: task.id, at, actor: operator, changes }),
  ];
}

/**
 * 繰り返しのこの回を飛ばす。完了の記録は作らず、同じタスクの日付を次の回へ進める。
 * 完了で次の回を作るときと同じく、メモ欄のチェックを外す。
 * 次の回が無い（終了日を過ぎる）ときは null を返す。
 */
export async function skipOccurrence(db: D1Database, task: Task, now: Date, operator: Operator = "user"): Promise<Task | null> {
  const next = nextSchedule(task, tokyoDate(now));
  if (!next) return null;
  await db.batch(rescheduleStatements(db, task, next, task.memo && uncheckAll(task.memo), "skipped", now, operator));
  return getTask(db, task.id);
}

/**
 * 飛ばしたのを元に戻す。そのタスクの最後の出来事が「飛ばす」で、日付がその後のままのときだけ戻せる。
 * 戻せなければ null を返す。
 */
export async function unskipOccurrence(db: D1Database, task: Task, now: Date, operator: Operator = "user"): Promise<Task | null> {
  const last = await db
    .prepare("SELECT kind, changes FROM task_event WHERE task_id = ? AND kind <> 'presented' ORDER BY at DESC, rowid DESC LIMIT 1")
    .bind(task.id)
    .first<{ kind: string; changes: string | null }>();
  const changes = last?.kind === "edited" && last.changes ? (JSON.parse(last.changes) as Changes) : null;
  if (!changes?.skipped) return null;
  const before = { ...task, occurs_on: changes.skipped.from as string | null };
  for (const key of SKIP_COLUMNS) {
    const change = key === "occurs_on" ? changes.skipped : changes[key];
    if (!change) continue;
    if (task[key] !== change.to) return null;
    before[key] = change.from as string | null;
  }
  // 飛ばしたときに外したチェックを戻す。その後でメモ欄を書き換えていたら、今のメモ欄を残す。
  const memo = changes.memo && task.memo === changes.memo.to ? (changes.memo.from as string | null) : task.memo;
  await db.batch(rescheduleStatements(db, task, before, memo, "unskipped", now, operator));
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
          eventStatement(db, {
            kind: "edited",
            task_id: task.id,
            at,
            actor: "user",
            changes: { tags: { from: task.tags, to: [...task.tags, name].sort() } },
          }),
        ]
      : dismissStatements(db, task.id, name),
  );
  return getTask(db, task.id);
}
