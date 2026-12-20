import type {
  NewTask,
  Project,
  ReviewAction,
  TagCount,
  Task,
  TaskChange,
  TaskStatus,
  WeeklyReview,
} from "./types";

/** 画面で利用者に見せてよい失敗。reload はログインし直しが要るとき、offline は通信できないとき。 */
export class UiError extends Error {
  readonly reload: boolean;
  readonly offline: boolean;
  constructor(message: string, { reload = false, offline = false } = {}) {
    super(message);
    this.reload = reload;
    this.offline = offline;
  }
}

/**
 * API を呼ぶ。Access のログインが切れていると、JSON ではなくログイン画面へのリダイレクトが返る。
 * リダイレクトを追わずに受け、JSON でなければログイン切れとして扱う。
 */
export async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      headers: body === undefined ? {} : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: "manual",
    });
  } catch {
    throw new UiError("通信できませんでした。電波の良いところで、もう一度試してください。", { offline: true });
  }
  if (!(res.headers.get("content-type") ?? "").includes("application/json")) {
    throw new UiError("ログインが切れたようです。再読み込みしてください。", { reload: true });
  }
  const data = (await res.json()) as T & { error?: string };
  if (!res.ok) throw new UiError(data.error ?? `うまくいきませんでした (${res.status})`);
  return data;
}

export type TaskQuery = { status?: TaskStatus; project?: string; q?: string };

function query(params: Record<string, string | undefined>): string {
  const entries = Object.entries(params).filter((e): e is [string, string] => e[1] !== undefined);
  return entries.length ? `?${new URLSearchParams(entries)}` : "";
}

export const api = {
  listTasks: (q: TaskQuery = {}) => request<{ tasks: Task[]; dormant_count: number }>("GET", `/api/tasks${query(q)}`),
  getTask: (id: string) => request<{ task: Task }>("GET", `/api/tasks/${id}`),
  createTask: (task: NewTask) => request<{ task: Task }>("POST", "/api/tasks", task),
  updateTask: (id: string, change: TaskChange) => request<{ task: Task }>("PATCH", `/api/tasks/${id}`, change),
  resolveSuggestion: (id: string, action: "accept" | "dismiss", tag: string) =>
    request<{ task: Task }>("POST", `/api/tasks/${id}/suggestions/${action}`, { tag }),

  listProjects: () => request<{ projects: Project[] }>("GET", "/api/projects?status=all"),
  createProject: (name: string) => request<{ project: Project }>("POST", "/api/projects", { name }),
  setProjectStatus: (id: string, status: Project["status"]) =>
    request<{ project: Project }>("PATCH", `/api/projects/${id}`, { status }),

  listTags: () => request<{ tags: TagCount[] }>("GET", "/api/tags"),

  review: () => request<WeeklyReview>("GET", "/api/review"),
  sort: (id: string, action: ReviewAction) =>
    request<{ task: Task; dropped_this_week: number }>("POST", `/api/review/${id}`, { action }),

  pushKey: () => request<{ key: string }>("GET", "/api/push/key"),
  subscribePush: (subscription: PushSubscriptionJSON) => request<{ ok: true }>("POST", "/api/push/subscriptions", subscription),
  unsubscribePush: (endpoint: string) => request<{ ok: true }>("DELETE", "/api/push/subscriptions", { endpoint }),
};
