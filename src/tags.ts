import { newId } from "./domain/id";

/** タグを持てるもの。それぞれの結びつきの表と、持ち主を指す列。 */
const LINKS = {
  task: { table: "task_tag", owner: "task_id" },
  project: { table: "project_tag", owner: "project_id" },
} as const;

export type Tagged = keyof typeof LINKS;

/** SELECT の列として使う、確定したタグの名前の JSON 配列。名前の順に並べる。 */
export function tagsColumn(kind: Tagged): string {
  const { table, owner } = LINKS[kind];
  return `(SELECT json_group_array(name) FROM (
    SELECT tag.name FROM ${table} l JOIN tag ON tag.id = l.tag_id
    WHERE l.${owner} = ${kind}.id AND l.state = 'confirmed' ORDER BY tag.name
  ))`;
}

/**
 * 本人が付けたタグを、渡した名前の集合に置き換える。変更と同じ batch に入れる。
 * 無い名前のタグは作り、どこからも使われなくなったタグは消す。
 */
export function retagStatements(db: D1Database, kind: Tagged, id: string, names: string[], now: Date): D1PreparedStatement[] {
  const { table, owner } = LINKS[kind];
  return [
    ...names.map((name) => db.prepare("INSERT OR IGNORE INTO tag (id, name) VALUES (?, ?)").bind(newId(now), name)),
    db.prepare(`DELETE FROM ${table} WHERE ${owner} = ? AND state = 'confirmed'`).bind(id),
    ...names.map((name) =>
      db
        .prepare(
          `INSERT INTO ${table} (${owner}, tag_id, state, source) SELECT ?, id, 'confirmed', 'user' FROM tag WHERE name = ?
           ON CONFLICT (${owner}, tag_id) DO UPDATE SET state = 'confirmed'`,
        )
        .bind(id, name),
    ),
    db.prepare(
      "DELETE FROM tag WHERE id NOT IN (SELECT tag_id FROM task_tag) AND id NOT IN (SELECT tag_id FROM project_tag)",
    ),
  ];
}

export type TagCount = { name: string; count: number };

/** 使っているタグと、付いているタスクとプロジェクトの数。 */
export async function listTags(db: D1Database): Promise<TagCount[]> {
  const { results } = await db
    .prepare(
      `SELECT name, count FROM (
         SELECT name,
           (SELECT count(*) FROM task_tag WHERE tag_id = tag.id AND state = 'confirmed') +
           (SELECT count(*) FROM project_tag WHERE tag_id = tag.id AND state = 'confirmed') AS count
         FROM tag
       ) WHERE count > 0 ORDER BY name`,
    )
    .all<TagCount>();
  return results;
}
