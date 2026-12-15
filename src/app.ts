import { Hono } from "hono";
import { accessAuth, type AccessKeys } from "./auth";
import { isTaskStatus, type TaskFields } from "./domain/task";
import { isReviewAction } from "./domain/review";
import { sortTask, weeklyReview } from "./review";
import {
  countTasks,
  createTask,
  getTask,
  listTasks,
  updateTask,
  type ListFilter,
  type TaskChange,
} from "./tasks";

export type Deps = {
  now: () => Date;
  random: () => number;
  /** テストで Access の公開鍵を差し替える。省くと Access から取る。 */
  accessKeys?: AccessKeys;
};

export function createApp(deps: Deps) {
  const app = new Hono<{ Bindings: Env }>();
  app.use("/api/*", accessAuth(deps.accessKeys));

  app.post("/api/tasks", async (c) => {
    const fields = parseNewTask(await readJson(c.req.raw));
    if (typeof fields === "string") return c.json({ error: fields }, 400);
    const task = await createTask(c.env.DB, fields, deps.now());
    return c.json({ task }, 201);
  });

  app.get("/api/tasks", async (c) => {
    const filter = parseListFilter(c.req.query("status"), c.req.query("q"));
    if (typeof filter === "string") return c.json({ error: filter }, 400);
    const [tasks, dormant_count] = await Promise.all([
      listTasks(c.env.DB, filter),
      countTasks(c.env.DB, "dormant"),
    ]);
    return c.json({ tasks, dormant_count });
  });

  app.patch("/api/tasks/:id", async (c) => {
    const change = parseTaskChange(await readJson(c.req.raw));
    if (typeof change === "string") return c.json({ error: change }, 400);
    const task = await getTask(c.env.DB, c.req.param("id"));
    if (!task) return c.json({ error: "タスクが見つからない" }, 404);
    const updated = await updateTask(c.env.DB, task, change, "user", deps.now());
    if (!updated) return c.json({ error: `${task.status} から ${change.status} へは変えられない` }, 409);
    return c.json({ task: updated });
  });

  app.get("/api/review", async (c) => c.json(await weeklyReview(c.env.DB, deps.now(), deps.random)));

  app.post("/api/review/:id", async (c) => {
    const { action } = await readJson(c.req.raw);
    if (!isReviewAction(action)) return c.json({ error: "action は keep / someday / drop のどれかにする" }, 400);
    const task = await getTask(c.env.DB, c.req.param("id"));
    if (!task) return c.json({ error: "タスクが見つからない" }, 404);
    const sorted = await sortTask(c.env.DB, task, action, deps.now());
    if (!sorted) return c.json({ error: `${task.status} のタスクは仕分けられない` }, 409);
    return c.json(sorted);
  });

  return app;
}

// ここから下は HTTP の入力を検証してドメインの型に変える境界である。

type Body = Record<string, unknown>;

async function readJson(req: Request): Promise<Body> {
  const body: unknown = await req.json().catch(() => null);
  return typeof body === "object" && body !== null && !Array.isArray(body) ? (body as Body) : {};
}

/** 既定は active。q があれば状態に関係なく探す。status=all は全状態。 */
function parseListFilter(status: string | undefined, q: string | undefined): ListFilter | string {
  const query = q?.trim() || null;
  if (status === undefined) return { status: query ? null : "active", q: query };
  if (status === "all") return { status: null, q: query };
  return isTaskStatus(status) ? { status, q: query } : `status が不正である: ${status}`;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

function parseDate(value: unknown): string | null | undefined {
  if (value === null) return null;
  if (typeof value !== "string" || !DATE.test(value)) return undefined;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(value) ? value : undefined;
}

/** 本文にある項目だけを読む。不正な値があればエラーの文を返す。 */
function parseFields(body: Body): Partial<TaskFields> | string {
  const fields: Partial<TaskFields> = {};
  if ("title" in body) {
    const title = typeof body.title === "string" ? body.title.trim() : "";
    if (!title) return "title は空にできない";
    fields.title = title;
  }
  if ("memo" in body) fields.memo = body.memo === null ? null : String(body.memo);
  for (const key of ["hard_due", "soft_target"] as const) {
    if (!(key in body)) continue;
    const date = parseDate(body[key]);
    if (date === undefined) return `${key} は YYYY-MM-DD か null で指定する`;
    fields[key] = date;
  }
  return fields;
}

function parseNewTask(body: Body): TaskFields | string {
  const fields = parseFields(body);
  if (typeof fields === "string") return fields;
  if (fields.title === undefined) return "title は空にできない";
  return { memo: null, hard_due: null, soft_target: null, ...fields, title: fields.title };
}

function parseTaskChange(body: Body): TaskChange | string {
  const fields = parseFields(body);
  if (typeof fields === "string") return fields;
  if (!("status" in body)) {
    return Object.keys(fields).length > 0 ? { fields } : "変更する項目が無い";
  }
  if (!isTaskStatus(body.status)) return `status が不正である: ${String(body.status)}`;
  return { fields, status: body.status };
}
