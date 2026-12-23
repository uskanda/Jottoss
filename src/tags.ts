import { newId } from "./domain/id";

/** タグを持てるもの。それぞれの結びつきの表と、持ち主を指す列。 */
const LINKS = {
  task: { table: "task_tag", owner: "task_id" },
  project: { table: "project_tag", owner: "project_id" },
  memo: { table: "memo_tag", owner: "memo_id" },
  media: { table: "media_tag", owner: "media_id" },
  bookmark: { table: "bookmark_tag", owner: "bookmark_id" },
} as const;

export type Tagged = keyof typeof LINKS;

export type TagState = "confirmed" | "suggested";

/** タグを付けたもの。メディアとブックマークは、LLM が付けたタグも承認を待たずに確定で持つ。 */
export type TagSource = "user" | "llm";

/**
 * SELECT の列として使う、タグの名前の JSON 配列。既定は確定したタグ。名前の順に並べる。
 * source を渡すと、そのものが付けたタグだけにする。
 */
export function tagsColumn(kind: Tagged, state: TagState = "confirmed", source?: TagSource): string {
  const { table, owner } = LINKS[kind];
  return `(SELECT json_group_array(name) FROM (
    SELECT tag.name FROM ${table} l JOIN tag ON tag.id = l.tag_id
    WHERE l.${owner} = ${kind}.id AND l.state = '${state}'${source ? ` AND l.source = '${source}'` : ""} ORDER BY tag.name
  ))`;
}

/**
 * 確定したタグを、渡した名前の集合に置き換える。変更と同じ batch に入れる。
 * 無い名前のタグは作り、どこからも使われなくなったタグは消す。
 * 残るタグの付けたもの（source）は変えない。新しく付くタグは本人のタグになる。
 */
export function retagStatements(db: D1Database, kind: Tagged, id: string, names: string[], now: Date): D1PreparedStatement[] {
  const { table, owner } = LINKS[kind];
  return [
    db
      .prepare(
        `DELETE FROM ${table} WHERE ${owner} = ? AND state = 'confirmed'
         AND tag_id NOT IN (SELECT id FROM tag WHERE name IN (SELECT value FROM json_each(?)))`,
      )
      .bind(id, JSON.stringify(names)),
    ...addTagStatements(db, kind, id, names, now),
  ];
}

/**
 * 確定したタグに、渡した名前を足す。無い名前のタグは作る。
 * 付いているタグはそのままで、付けたもの（source）も変えない。
 */
export function addTagStatements(
  db: D1Database,
  kind: Tagged,
  id: string,
  names: string[],
  now: Date,
  source: TagSource = "user",
): D1PreparedStatement[] {
  const { table, owner } = LINKS[kind];
  return [
    ...names.map((name) => db.prepare("INSERT OR IGNORE INTO tag (id, name) VALUES (?, ?)").bind(newId(now), name)),
    ...names.map((name) =>
      db
        .prepare(
          `INSERT INTO ${table} (${owner}, tag_id, state, source) SELECT ?, id, 'confirmed', '${source}' FROM tag WHERE name = ?
           ON CONFLICT (${owner}, tag_id) DO UPDATE SET state = 'confirmed'`,
        )
        .bind(id, name),
    ),
    sweepStatement(db),
  ];
}

/** 確定したタグから、渡した名前を外す。付いていない名前は無視する。 */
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
  const unused = Object.values(LINKS).map(({ table }) => `id NOT IN (SELECT tag_id FROM ${table})`);
  return db.prepare(`DELETE FROM tag WHERE ${unused.join(" AND ")}`);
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

/**
 * 使っているタグと、付いている数。
 * 種類を渡さなければ、タスク・プロジェクト・メモに付いた数を返す。タスクとメモのタグの欄と、タグの提案がこれを使う。
 * メディアとブックマークのタグは LLM が多く付けるので、種類を渡したときだけ、その種類に付いた数を返す。
 */
export async function listTags(db: D1Database, kind?: "media" | "bookmark"): Promise<TagCount[]> {
  if (kind) {
    const { table, owner } = LINKS[kind];
    // 実体の届いていないメディアは一覧に出ないので、数えない。
    const listed = kind === "media" ? " AND media.mime_type IS NOT NULL" : "";
    const { results } = await db
      .prepare(
        `SELECT tag.name, count(*) AS count FROM ${table} l
         JOIN tag ON tag.id = l.tag_id JOIN ${kind} ON ${kind}.id = l.${owner}
         WHERE l.state = 'confirmed'${listed} GROUP BY tag.id ORDER BY tag.name`,
      )
      .all<TagCount>();
    return results;
  }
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

// ここから下は HTTP の入力の検証で、タグを持つものの API が使う。

const TAG_MAX = 50;

/** タグの名前の配列を読む。前後の空白と重複を落とす。配列でなければ undefined を返す。 */
export function parseTags(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const names = value.map((v) => (typeof v === "string" ? v.trim() : ""));
  if (names.some((name) => !name || name.length > TAG_MAX)) return undefined;
  return [...new Set(names)];
}

export const TAGS_ERROR = `tags は${TAG_MAX}字までの名前の配列で指定する`;
