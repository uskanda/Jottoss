import { newId } from "./domain/id";
import { tokyoDate } from "./domain/time";
import { retagStatements, tagsColumn } from "./tags";

export const PROJECT_STATUSES = ["active", "archived"] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];

export function isProjectStatus(value: unknown): value is ProjectStatus {
  return PROJECT_STATUSES.includes(value as ProjectStatus);
}

export type Project = {
  id: string;
  name: string;
  memo: string | null;
  status: ProjectStatus;
  tags: string[];
  active_count: number; // このプロジェクトの、今やるに出ているタスクの数
  created_at: string;
  updated_at: string;
};

export type ProjectFields = Pick<Project, "name" | "memo" | "status">;
export type ProjectChange = { fields: Partial<ProjectFields>; tags?: string[] };

/** 最初の引数は今日の日付。まだ今やるに出していない繰り返しの回は数えない。 */
const SELECT = `SELECT project.*, ${tagsColumn("project")} AS tags,
  (SELECT count(*) FROM task WHERE task.project_id = project.id AND task.status = 'active' AND (task.show_from IS NULL OR task.show_from <= ?)) AS active_count
  FROM project`;

type Row = Omit<Project, "tags"> & { tags: string };
const toProject = (row: Row): Project => ({ ...row, tags: JSON.parse(row.tags) as string[] });

export async function getProject(db: D1Database, id: string, now: Date): Promise<Project | null> {
  const row = await db.prepare(`${SELECT} WHERE id = ?`).bind(tokyoDate(now), id).first<Row>();
  return row && toProject(row);
}

/** status が null ならアーカイブしたものも返す。名前の順に並べる。 */
export async function listProjects(db: D1Database, status: ProjectStatus | null, now: Date): Promise<Project[]> {
  const { results } = await db
    .prepare(`${SELECT} WHERE ? IS NULL OR status = ? ORDER BY name, id`)
    .bind(tokyoDate(now), status, status)
    .all<Row>();
  return results.map(toProject);
}

export async function createProject(db: D1Database, name: string, memo: string | null, tags: string[], now: Date): Promise<Project> {
  const id = newId(now);
  const at = now.toISOString();
  await db.batch([
    db.prepare("INSERT INTO project (id, name, memo, status, created_at, updated_at) VALUES (?, ?, ?, 'active', ?, ?)").bind(id, name, memo, at, at),
    ...retagStatements(db, "project", id, tags, now),
  ]);
  return (await getProject(db, id, now))!;
}

export async function updateProject(db: D1Database, id: string, change: ProjectChange, now: Date): Promise<Project | null> {
  const columns = Object.keys(change.fields) as (keyof ProjectFields)[];
  await db.batch([
    db
      .prepare(`UPDATE project SET ${columns.map((c) => `${c} = ?, `).join("")}updated_at = ? WHERE id = ?`)
      .bind(...columns.map((c) => change.fields[c] ?? null), now.toISOString(), id),
    ...(change.tags ? retagStatements(db, "project", id, change.tags, now) : []),
  ]);
  return getProject(db, id, now);
}
