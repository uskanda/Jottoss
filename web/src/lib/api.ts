import type {
  Memo,
  MemoTaskIds,
  MemoView,
  NewTask,
  Project,
  ReviewAction,
  SearchResult,
  TagCount,
  Task,
  TaskChange,
  TaskStatus,
  WeeklyReview,
} from "./types";

/** 画面で利用者に見せてよい失敗。reload はログインし直しが要るとき、offline は通信できないかサーバーが一時的に失敗したとき（後で送り直せる）。 */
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
 * リダイレクトを追わずに受け、リダイレクトだけをログイン切れとして扱う。
 * サーバーの失敗は JSON で返る。それ以外の JSON でない応答（Cloudflare の障害ページなど）は、一時的な失敗として扱う。
 */
export async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  return send<T>(method, path, body === undefined ? {} : { type: "application/json", body: JSON.stringify(body) });
}

async function send<T>(method: string, path: string, { type, body }: { type?: string; body?: BodyInit }): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, { method, headers: type ? { "content-type": type } : {}, body, redirect: "manual" });
  } catch {
    throw new UiError("通信できませんでした。電波の良いところで、もう一度試してください。", { offline: true });
  }
  if (res.type === "opaqueredirect" || (res.status >= 300 && res.status < 400)) {
    throw new UiError("ログインが切れたようです。再読み込みしてください。", { reload: true });
  }
  // サーバー側の失敗（5xx）は一時的なものとして、通信できないときと同じく送信待ちに残して後で送り直す。
  const retry = res.status >= 500;
  if (!(res.headers.get("content-type") ?? "").includes("application/json")) {
    throw new UiError(`サーバーが応答できませんでした (${res.status})。少し待ってから、もう一度試してください。`, { offline: true });
  }
  const data = (await res.json()) as T & { error?: string };
  if (!res.ok) throw new UiError(data.error ?? `うまくいきませんでした (${res.status})`, { offline: retry });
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

  listMemos: (view: MemoView) => request<{ memos: Memo[]; taskIds: MemoTaskIds }>("GET", `/api/memos?view=${view}&limit=200`),
  getMemo: (id: string) => request<{ memo: Memo; taskId: string | null }>("GET", `/api/memos/${encodeURIComponent(id)}`),
  /** 添付は先に uploadAttachment で送ってから、同じ id でメモを作る。 */
  createMemo: (id: string, body: string) => request<{ memo: Memo }>("POST", "/api/memos", { id, body }),
  /** body と tags のどちらか一方でよい。tags は付け直し。 */
  editMemo: (id: string, change: { body?: string; tags?: string[] }) =>
    request<{ memo: Memo }>("PATCH", `/api/memos/${encodeURIComponent(id)}`, change),
  deleteMemo: (id: string) => request<{ deleted: true }>("DELETE", `/api/memos/${encodeURIComponent(id)}`),
  removeAttachment: (memoId: string, attachmentId: string) =>
    request<{ memo: Memo }>("DELETE", `/api/memos/${encodeURIComponent(memoId)}/attachments/${encodeURIComponent(attachmentId)}`),
  uploadAttachment: (memoId: string, attachmentId: string, file: File) =>
    send<{ ok: true }>("PUT", `/api/attachments/${encodeURIComponent(attachmentId)}${query({ memoId, fileName: file.name })}`, {
      type: file.type || "application/octet-stream",
      body: file,
    }),
  /** タスクを消し、タイトルだけをメモに残す。元のメモがあれば、そのメモに戻る。取り消せない。 */
  taskToMemo: (id: string) => request<{ memo: Memo; created: boolean }>("POST", `/api/tasks/${encodeURIComponent(id)}/memo`, {}),
  memoToTask: (id: string) => request<{ task: Task; created: boolean }>("POST", `/api/memos/${encodeURIComponent(id)}/task`, {}),

  search: (q: string) => request<SearchResult>("GET", `/api/search${query({ q })}`),

  pushKey: () => request<{ key: string }>("GET", "/api/push/key"),
  subscribePush: (subscription: PushSubscriptionJSON) => request<{ ok: true }>("POST", "/api/push/subscriptions", subscription),
  unsubscribePush: (endpoint: string) => request<{ ok: true }>("DELETE", "/api/push/subscriptions", { endpoint }),
};
