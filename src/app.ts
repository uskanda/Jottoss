import { Hono } from "hono";
import { isTaskStatus, type TaskFields } from "./domain/task";
import { countTasks, createTask, listTasks } from "./tasks";

export type Deps = {
  now: () => Date;
  random: () => number;
};

export function createApp(deps: Deps) {
  const app = new Hono<{ Bindings: Env }>();

  app.post("/api/tasks", async (c) => {
    const fields = parseNewTask(await readJson(c.req.raw));
    if (typeof fields === "string") return c.json({ error: fields }, 400);
    const task = await createTask(c.env.DB, fields, deps.now());
    return c.json({ task }, 201);
  });

  app.get("/api/tasks", async (c) => {
    const status = c.req.query("status") ?? "active";
    if (!isTaskStatus(status)) return c.json({ error: `status が不正である: ${status}` }, 400);
    const [tasks, dormant_count] = await Promise.all([
      listTasks(c.env.DB, status),
      countTasks(c.env.DB, "dormant"),
    ]);
    return c.json({ tasks, dormant_count });
  });

  return app;
}

// ここから下は HTTP の入力を検証してドメインの型に変える境界である。

type Body = Record<string, unknown>;

async function readJson(req: Request): Promise<Body> {
  const body: unknown = await req.json().catch(() => null);
  return typeof body === "object" && body !== null && !Array.isArray(body) ? (body as Body) : {};
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

function parseDate(value: unknown): string | null | undefined {
  if (value === null) return null;
  if (typeof value !== "string" || !DATE.test(value)) return undefined;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(value) ? value : undefined;
}

function parseNewTask(body: Body): TaskFields | string {
  const title = typeof body.title === "string" ? body.title.trim() : "";
  if (!title) return "title は空にできない";
  const memo = body.memo === undefined || body.memo === null ? null : String(body.memo);
  const hard_due = body.hard_due === undefined ? null : parseDate(body.hard_due);
  const soft_target = body.soft_target === undefined ? null : parseDate(body.soft_target);
  if (hard_due === undefined || soft_target === undefined) return "日付は YYYY-MM-DD で指定する";
  return { title, memo, hard_due, soft_target };
}
