import { newId } from "./domain/id";

/** タグを持てるもの。それぞれの結びつきの表と、持ち主を指す列。 */
const LINKS = {
  task: { table: "task_tag", owner: "task_id" },
  project: { table: "project_tag", owner: "project_id" },
  memo: { table: "memo_tag", owner: "memo_id" },
} as const;

export type Tagged = keyof typeof LINKS;

export type TagState = "confirmed" | "suggested";

/** SELECT の列として使う、タグの名前の JSON 配列。既定は確定したタグ。名前の順に並べる。 */
export function tagsColumn(kind: Tagged, state: TagState = "confirmed"): string {
  const { table, owner } = LINKS[kind];
  return `(SELECT json_group_array(name) FROM (
    SELECT tag.name FROM ${table} l JOIN tag ON tag.id = l.tag_id
    WHERE l.${owner} = ${kind}.id AND l.state = '${state}' ORDER BY tag.name
  ))`;
}

/**
 * 本人が付けたタグを、渡した名前の集合に置き換える。変更と同じ batch に入れる。
 * 無い名前のタグは作り、どこからも使われなくなったタグは消す。
 */
export function retagStatements(db: D1Database, kind: Tagged, id: string, names: string[], now: Date): D1PreparedStatement[] {
  const { table, owner } = LINKS[kind];
  return [
    db.prepare(`DELETE FROM ${table} WHERE ${owner} = ? AND state = 'confirmed'`).bind(id),
    ...addTagStatements(db, kind, id, names, now),
  ];
}

/** 本人が付けたタグに、渡した名前を足す。付いているタグはそのまま。無い名前のタグは作る。 */
export function addTagStatements(db: D1Database, kind: Tagged, id: string, names: string[], now: Date): D1PreparedStatement[] {
  const { table, owner } = LINKS[kind];
  return [
    ...names.map((name) => db.prepare("INSERT OR IGNORE INTO tag (id, name) VALUES (?, ?)").bind(newId(now), name)),
    ...names.map((name) =>
      db
        .prepare(
          `INSERT INTO ${table} (${owner}, tag_id, state, source) SELECT ?, id, 'confirmed', 'user' FROM tag WHERE name = ?
           ON CONFLICT (${owner}, tag_id) DO UPDATE SET state = 'confirmed'`,
        )
        .bind(id, name),
    ),
    sweepStatement(db),
  ];
}

/** 本人が付けたタグから、渡した名前を外す。付いていない名前は無視する。 */
export function removeTagStatements(db: D1Database, kind: Tagged, id: string, names: string[]): D1PreparedStatement[] {
  const { table, owner } = LINKS[kind];
  return [
    db
      .prepare(
        `DELETE FROM ${table} WHERE ${owner} = ? AND state = 'confirmed'
         AND tag_id IN (SELECT id FROM tag WHERE name IN (SELECT value FROM json_each(?)))`,
      )
      .bind(id, JSON.stringify(names)),
    sweepStatement(db),
  ];
}

/** どこからも使われなくなったタグを消す。承認待ちの提案が指しているタグは残す。 */
export function sweepStatement(db: D1Database): D1PreparedStatement {
  return db.prepare(
    `DELETE FROM tag WHERE id NOT IN (SELECT tag_id FROM task_tag) AND id NOT IN (SELECT tag_id FROM project_tag)
       AND id NOT IN (SELECT tag_id FROM memo_tag)`,
  );
}

/**
 * タスクの承認待ちの提案を、渡した名前の集合に置き換える。
 * すでに確定しているタグは提案にしない。提案は本人の操作ではないので、last_touched_at は動かさない。
 */
export function suggestStatements(db: D1Database, taskId: string, names: string[], now: Date): D1PreparedStatement[] {
  return [
    ...names.map((name) => db.prepare("INSERT OR IGNORE INTO tag (id, name) VALUES (?, ?)").bind(newId(now), name)),
    db.prepare("DELETE FROM task_tag WHERE task_id = ? AND state = 'suggested'").bind(taskId),
    ...names.map((name) =>
      db
        .prepare("INSERT OR IGNORE INTO task_tag (task_id, tag_id, state, source) SELECT ?, id, 'suggested', 'llm' FROM tag WHERE name = ?")
        .bind(taskId, name),
    ),
    sweepStatement(db),
  ];
}

const SUGGESTED = "task_id = ? AND state = 'suggested' AND tag_id = (SELECT id FROM tag WHERE name = ?)";

/** 提案を確定に変える。source は llm のまま残し、提案から付いたタグだと分かるようにする。 */
export function acceptStatement(db: D1Database, taskId: string, name: string): D1PreparedStatement {
  return db.prepare(`UPDATE task_tag SET state = 'confirmed' WHERE ${SUGGESTED}`).bind(taskId, name);
}

/** 提案を消す。その提案のためだけにあったタグも消す。 */
export function dismissStatements(db: D1Database, taskId: string, name: string): D1PreparedStatement[] {
  return [db.prepare(`DELETE FROM task_tag WHERE ${SUGGESTED}`).bind(taskId, name), sweepStatement(db)];
}

export type TagCount = { name: string; count: number };

/** 使っているタグと、付いているタスク・プロジェクト・メモの数。 */
export async function listTags(db: D1Database): Promise<TagCount[]> {
  const { results } = await db
    .prepare(
      `SELECT name, count FROM (
         SELECT name,
           (SELECT count(*) FROM task_tag WHERE tag_id = tag.id AND state = 'confirmed') +
           (SELECT count(*) FROM project_tag WHERE tag_id = tag.id AND state = 'confirmed') +
           (SELECT count(*) FROM memo_tag WHERE tag_id = tag.id AND state = 'confirmed') AS count
         FROM tag
       ) WHERE count > 0 ORDER BY name`,
    )
    .all<TagCount>();
  return results;
}

// ここから下は HTTP の入力の検証で、タスク・プロジェクト・メモの API が使う。

const TAG_MAX = 50;

/** タグの名前の配列を読む。前後の空白と重複を落とす。配列でなければ undefined を返す。 */
export function parseTags(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const names = value.map((v) => (typeof v === "string" ? v.trim() : ""));
  if (names.some((name) => !name || name.length > TAG_MAX)) return undefined;
  return [...new Set(names)];
}

export const TAGS_ERROR = `tags は${TAG_MAX}字までの名前の配列で指定する`;
