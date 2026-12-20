import { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod";
import { TASK_STATUSES, type Task } from "./domain/task";

// Claude などの MCP クライアントに、Jottoss のタスクを読み書きするツールを出す。
// ツールは REST API を同じ Worker の中で呼ぶ。入力の検証、カレンダーへの反映、タグの提案を
// API と同じ1か所で行い、MCP 用の別の経路を作らないため。

export type ApiReply = { status: number; body: any };
/** REST API を1回呼ぶ。認証は呼び出し元の要求のものを引き継ぐ。 */
export type CallApi = (method: string, path: string, body?: unknown) => Promise<ApiReply>;

type Project = { id: string; name: string; status: string };

const INSTRUCTIONS = `Jottoss は、続けることを最優先にした本人用の ToDo である。
- 投入はタイトル1行でよい。プロジェクトやタグは、本人が言ったときだけ付ける。
- hard_due は本当の締切、soft_target は目安である。どちらも YYYY-MM-DD（日本時間）で書く。
- 7日間触らなかったタスクは、毎日の処理で自動的に「寝かせ」（dormant）になる。寝かせにする操作は無い。
- 週次レビューでは、寝かせ・いつかのタスクを「続ける」「いつか」「捨てる」に仕分ける。捨てることは成功として扱う。
- タグは suggest_tags で提案できる。承認と却下は本人がアプリで行う。
- タスクの id は、完全な id か末尾6文字で指定できる。プロジェクトは名前か、1つに決まる名前の一部で指定できる。`;

class ToolError extends Error {}

const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe("YYYY-MM-DD（日本時間）");
const TASK_ID = z.string().min(1).describe("タスクの id。完全な id か、末尾6文字");

export function mcpServer(api: CallApi): McpServer {
  const server = new McpServer({ name: "jottoss", version: "1.0.0" }, { instructions: INSTRUCTIONS });

  async function request(method: string, path: string, body?: unknown): Promise<any> {
    const reply = await api(method, path, body);
    if (reply.status >= 400) throw new ToolError(reply.body?.error ?? `HTTP ${reply.status}`);
    return reply.body;
  }

  async function projects(): Promise<Project[]> {
    return (await request("GET", "/api/projects?status=all")).projects;
  }

  /** 名前の完全一致か、1つに決まる部分一致でプロジェクトを選ぶ。CLI と同じ決め方にする。 */
  async function projectId(name: string | null | undefined): Promise<string | null | undefined> {
    if (name === undefined || name === null) return name;
    const all = await projects();
    const exact = all.filter((p) => p.name === name);
    const matches = exact.length > 0 ? exact : all.filter((p) => p.name.includes(name));
    if (matches.length === 1) return matches[0]!.id;
    if (matches.length === 0) throw new ToolError(`「${name}」というプロジェクトは無い。list_projects で一覧を見る`);
    throw new ToolError(`「${name}」に当てはまるプロジェクトが複数ある: ${matches.map((p) => p.name).join("、")}`);
  }

  /** 完全な id か末尾の数文字から、タスクの id を1つに決める。 */
  async function taskId(given: string): Promise<string> {
    const wanted = given.trim().toUpperCase();
    if (/^[0-9A-HJKMNP-TV-Z]{26}$/.test(wanted)) return wanted;
    const { tasks } = (await request("GET", "/api/tasks?status=all")) as { tasks: Task[] };
    const matches = tasks.filter((t) => t.id.endsWith(wanted));
    if (matches.length === 1) return matches[0]!.id;
    if (matches.length === 0) throw new ToolError(`id が ${given} のタスクは無い`);
    throw new ToolError(`${given} に当てはまるタスクが複数ある: ${matches.map((t) => `${t.id} ${t.title}`).join("、")}`);
  }

  /** project_id をプロジェクトの名前に置き換えて、Claude が読みやすい形にする。 */
  async function present(tasks: Task[]) {
    const names = new Map((await projects()).map((p) => [p.id, p.name]));
    return tasks.map(({ project_id, last_touched_at: _, ...task }) => ({
      ...task,
      project: project_id === null ? null : (names.get(project_id) ?? null),
    }));
  }

  async function presentOne(task: Task) {
    return { task: (await present([task]))[0] };
  }

  /** ツールの処理を包む。API が断ったときは、その理由をツールの失敗として返す。 */
  function tool<A>(run: (args: A) => Promise<unknown>) {
    return async (args: A) => {
      try {
        const result = await run(args);
        return { content: [{ type: "text" as const, text: JSON.stringify(result) }] };
      } catch (error) {
        if (!(error instanceof ToolError)) throw error;
        return { content: [{ type: "text" as const, text: error.message }], isError: true };
      }
    };
  }

  const readOnly = { readOnlyHint: true, openWorldHint: false };
  const writes = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };

  server.registerTool(
    "list_tasks",
    {
      title: "タスクの一覧",
      description:
        "タスクを一覧する。何も指定しなければ今やるもの（active）だけを返す。query・project・tag・suggested のどれかを指定すると、状態に関係なく探す。",
      inputSchema: z.object({
        status: z.enum([...TASK_STATUSES, "all"]).optional().describe("状態で絞る。all は全状態"),
        query: z.string().optional().describe("タイトルに含まれる語"),
        project: z.string().optional().describe("プロジェクトの名前。none は未分類"),
        tag: z.string().optional().describe("タグの名前"),
        suggested: z.boolean().optional().describe("true なら承認待ちのタグの提案があるものだけ"),
      }),
      annotations: readOnly,
    },
    tool(async (args: { status?: string; query?: string; project?: string; tag?: string; suggested?: boolean }) => {
      const query = new URLSearchParams();
      if (args.status) query.set("status", args.status);
      if (args.query) query.set("q", args.query);
      if (args.project) query.set("project", args.project === "none" ? "none" : (await projectId(args.project))!);
      if (args.tag) query.set("tag", args.tag);
      if (args.suggested) query.set("suggested", "1");
      const { tasks, dormant_count } = await request("GET", `/api/tasks?${query}`);
      return { tasks: await present(tasks), dormant_count };
    }),
  );

  server.registerTool(
    "get_task",
    {
      title: "タスクを見る",
      description: "タスクを1件、メモも含めて返す。",
      inputSchema: z.object({ id: TASK_ID }),
      annotations: readOnly,
    },
    tool(async ({ id }: { id: string }) => presentOne((await request("GET", `/api/tasks/${await taskId(id)}`)).task)),
  );

  server.registerTool(
    "add_task",
    {
      title: "タスクを入れる",
      description: "タスクを1件入れる。タイトルだけでよい。タグを付けなければ、Jottoss がタグを提案する。",
      inputSchema: z.object({
        title: z.string().min(1),
        memo: z.string().optional(),
        hard_due: DATE.optional().describe("本当の締切。YYYY-MM-DD"),
        soft_target: DATE.optional().describe("目安の日。YYYY-MM-DD"),
        project: z.string().optional().describe("プロジェクトの名前"),
        tags: z.array(z.string()).optional().describe("タグの名前。本人が言ったときだけ付ける"),
      }),
      annotations: writes,
    },
    tool(async (args: { title: string; memo?: string; hard_due?: string; soft_target?: string; project?: string; tags?: string[] }) => {
      const { project, ...rest } = args;
      const { task } = await request("POST", "/api/tasks", { ...rest, project_id: await projectId(project) });
      return presentOne(task);
    }),
  );

  server.registerTool(
    "update_task",
    {
      title: "タスクを直す",
      description:
        "タスクの項目や状態を変える。書いた項目だけを変える。null を渡すとその項目を消す。tags は付け直しで、渡したタグだけが残る。状態は active・someday・done・dropped に変えられる（dormant は毎日の処理だけが決める）。",
      inputSchema: z.object({
        id: TASK_ID,
        title: z.string().min(1).optional(),
        memo: z.string().nullable().optional(),
        hard_due: DATE.nullable().optional(),
        soft_target: DATE.nullable().optional(),
        project: z.string().nullable().optional().describe("プロジェクトの名前。null で未分類にする"),
        tags: z.array(z.string()).optional(),
        status: z.enum(["active", "someday", "done", "dropped"]).optional(),
      }),
      annotations: writes,
    },
    tool(async (args: { id: string; project?: string | null; [key: string]: unknown }) => {
      const { id, project, ...rest } = args;
      const change: Record<string, unknown> = { ...rest };
      if (project !== undefined) change.project_id = await projectId(project);
      return presentOne((await request("PATCH", `/api/tasks/${await taskId(id)}`, change)).task);
    }),
  );

  server.registerTool(
    "list_projects",
    {
      title: "プロジェクトの一覧",
      description: "プロジェクトと、それぞれの今やるタスクの件数を返す。",
      inputSchema: z.object({ include_archived: z.boolean().optional().describe("true ならアーカイブしたものも") }),
      annotations: readOnly,
    },
    tool(async ({ include_archived }: { include_archived?: boolean }) =>
      request("GET", `/api/projects${include_archived ? "?status=all" : ""}`),
    ),
  );

  server.registerTool(
    "add_project",
    {
      title: "プロジェクトを作る",
      description: "プロジェクトを作る。",
      inputSchema: z.object({
        name: z.string().min(1),
        memo: z.string().optional(),
        tags: z.array(z.string()).optional(),
      }),
      annotations: writes,
    },
    tool(async (args: { name: string; memo?: string; tags?: string[] }) => request("POST", "/api/projects", args)),
  );

  server.registerTool(
    "list_tags",
    {
      title: "タグの一覧",
      description: "使っているタグと、それぞれのタスクの件数を返す。",
      annotations: readOnly,
    },
    tool(async () => request("GET", "/api/tags")),
  );

  server.registerTool(
    "suggest_tags",
    {
      title: "タグを提案する",
      description: "タスクにタグを提案する。承認待ちの提案を、渡したタグに置き換える。本人が承認するまでタグにはならない。",
      inputSchema: z.object({ id: TASK_ID, tags: z.array(z.string()).min(1) }),
      annotations: writes,
    },
    tool(async ({ id, tags }: { id: string; tags: string[] }) =>
      presentOne((await request("POST", `/api/tasks/${await taskId(id)}/suggestions`, { tags })).task),
    ),
  );

  server.registerTool(
    "get_weekly_review",
    {
      title: "今週のレビュー",
      description: "今週のレビューの対象（寝かせ・いつかのタスク3〜5件）と、今週捨てた件数を返す。reviewed は仕分け済みかどうか。",
      annotations: readOnly,
    },
    tool(async () => {
      const review = await request("GET", "/api/review");
      return { ...review, tasks: await present(review.tasks) };
    }),
  );

  server.registerTool(
    "sort_review_task",
    {
      title: "レビューで仕分ける",
      description: "レビューの対象のタスクを、keep（続ける）・someday（いつか）・drop（捨てる）に仕分ける。本人が選んだ答えを渡す。",
      inputSchema: z.object({ id: TASK_ID, action: z.enum(["keep", "someday", "drop"]) }),
      annotations: writes,
    },
    tool(async ({ id, action }: { id: string; action: string }) => {
      const sorted = await request("POST", `/api/review/${await taskId(id)}`, { action });
      return { ...sorted, ...(sorted.task ? await presentOne(sorted.task) : {}) };
    }),
  );

  return server;
}
