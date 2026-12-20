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

/** API を1回呼び、JSON の本文を返す。失敗は UiError で知らせる。どこへどう送るかは Web とアプリで違う。 */
export type Requester = <T>(method: string, path: string, body?: unknown) => Promise<T>;

export type TaskQuery = { status?: TaskStatus; project?: string; q?: string };

function query(params: Record<string, string | undefined>): string {
  const entries = Object.entries(params).filter((e): e is [string, string] => e[1] !== undefined);
  return entries.length ? `?${new URLSearchParams(entries)}` : "";
}

/** JSON の応答を読む。JSON でなければ Access のログイン画面に回されたとみなす。 */
export async function readReply<T>(res: Response, loginExpired: string): Promise<T> {
  if (!(res.headers.get("content-type") ?? "").includes("application/json")) {
    throw new UiError(loginExpired, { reload: true });
  }
  const data = (await res.json()) as T & { error?: string };
  if (!res.ok) throw new UiError(data.error ?? `うまくいきませんでした (${res.status})`);
  return data;
}

export const OFFLINE_MESSAGE = "通信できませんでした。電波の良いところで、もう一度試してください。";

export function createApi(request: Requester) {
  return {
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

    // Web の通知（Web Push）
    pushKey: () => request<{ key: string }>("GET", "/api/push/key"),
    subscribePush: (subscription: unknown) => request<{ ok: true }>("POST", "/api/push/subscriptions", subscription),
    unsubscribePush: (endpoint: string) => request<{ ok: true }>("DELETE", "/api/push/subscriptions", { endpoint }),

    // Android アプリの通知（Expo）
    registerExpoToken: (token: string) => request<{ ok: true }>("POST", "/api/push/expo", { token }),
    unregisterExpoToken: (token: string) => request<{ ok: true }>("DELETE", "/api/push/expo", { token }),
  };
}

export type Api = ReturnType<typeof createApi>;
