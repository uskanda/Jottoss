import type {
  Bookmark,
  BookmarkList,
  LibrarySort,
  Media,
  MediaKind,
  MediaList,
  Memo,
  MemoList,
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

const OFFLINE_MESSAGE = "通信できませんでした。電波の良いところで、もう一度試してください。";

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
    throw new UiError(OFFLINE_MESSAGE, { offline: true });
  }
  if (res.type === "opaqueredirect" || (res.status >= 300 && res.status < 400)) {
    throw new UiError("ログインが切れたようです。再読み込みしてください。", { reload: true });
  }
  // サーバー側の失敗（5xx）は一時的なものとして、通信できないときと同じく送信待ちに残して後で送り直す。
  const retry = res.status >= 500;
  if (!(res.headers.get("content-type") ?? "").includes("application/json")) {
    throw new UiError(`サーバーが応答できませんでした (${res.status})。少し待ってから、もう一度試してください。`, { offline: true });
  }
  let data: T & { error?: string };
  try {
    data = await res.json();
  } catch {
    throw new UiError(OFFLINE_MESSAGE, { offline: true }); // 本文の途中で切れた
  }
  if (!res.ok) throw new UiError(data.error ?? `うまくいきませんでした (${res.status})`, { offline: retry });
  return data;
}

export type TaskQuery = { status?: TaskStatus; project?: string; q?: string; upcoming?: "1" };

/**
 * 一覧の絞り込みと並び。cursor は前の応答の nextCursor で、その続きを読む。limit は1回に読む件数（200まで）。
 * sort を省くと新しい順になる。続きを読むときは、前と同じ sort を渡す。
 */
type ListQuery = { q?: string; tag?: string; memoId?: string; sort?: LibrarySort; cursor?: string; limit?: number };
export type MediaQuery = ListQuery & { kind?: MediaKind };
export type BookmarkQuery = ListQuery;

function query(params: Record<string, string | undefined>): string {
  const entries = Object.entries(params).filter((e): e is [string, string] => e[1] !== undefined);
  return entries.length ? `?${new URLSearchParams(entries)}` : "";
}

export const api = {
  listTasks: (q: TaskQuery = {}) => request<{ tasks: Task[]; dormant_count: number }>("GET", `/api/tasks${query(q)}`),
  getTask: (id: string) => request<{ task: Task }>("GET", `/api/tasks/${id}`),
  createTask: (task: NewTask) => request<{ task: Task }>("POST", "/api/tasks", task),
  /** next は、繰り返しのタスクを完了にしてできた次の回。 */
  updateTask: (id: string, change: TaskChange) => request<{ task: Task; next: Task | null }>("PATCH", `/api/tasks/${id}`, change),
  /** タイトルから読んだ日付の候補を、付けるか消す。 */
  resolveDateSuggestion: (id: string, action: "accept" | "dismiss") =>
    request<{ task: Task }>("POST", `/api/tasks/${id}/date-suggestion/${action}`, {}),
  /** 繰り返しのこの回を飛ばす。undo は、直前に飛ばしたのを戻す。 */
  skipTask: (id: string, undo = false) => request<{ task: Task }>("POST", `/api/tasks/${id}/skip`, undo ? { undo: true } : {}),
  resolveSuggestion: (id: string, action: "accept" | "dismiss", tag: string) =>
    request<{ task: Task }>("POST", `/api/tasks/${id}/suggestions/${action}`, { tag }),

  listProjects: () => request<{ projects: Project[] }>("GET", "/api/projects?status=all"),
  createProject: (name: string) => request<{ project: Project }>("POST", "/api/projects", { name }),
  setProjectStatus: (id: string, status: Project["status"]) =>
    request<{ project: Project }>("PATCH", `/api/projects/${id}`, { status }),

  /** 種類を省くと、タスク・プロジェクト・メモに付いたタグを返す。メディアとブックマークのタグは種類を渡して引く。 */
  listTags: (kind?: "media" | "bookmark") => request<{ tags: TagCount[] }>("GET", `/api/tags${query({ kind })}`),

  review: () => request<WeeklyReview>("GET", "/api/review"),
  sort: (id: string, action: ReviewAction) =>
    request<{ task: Task; dropped_this_week: number }>("POST", `/api/review/${id}`, { action }),

  listMemos: (view: MemoView) => request<MemoList>("GET", `/api/memos?view=${view}&limit=200`),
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

  // メディアとブックマークは取り込みが作る。画面からは見て、直して、消すだけである。
  listMedia: ({ limit, ...q }: MediaQuery = {}) => request<MediaList>("GET", `/api/media${query({ ...q, limit: limit?.toString() })}`),
  getMedia: (id: string) => request<{ media: Media }>("GET", `/api/media/${encodeURIComponent(id)}`),
  /** 送った項目だけを変える。tags は付け直し。 */
  editMedia: (id: string, change: { title?: string; note?: string; tags?: string[] }) =>
    request<{ media: Media }>("PATCH", `/api/media/${encodeURIComponent(id)}`, change),
  /** 実体とサムネイルも消える。取り消せない。 */
  deleteMedia: (id: string) => request<{ deleted: true }>("DELETE", `/api/media/${encodeURIComponent(id)}`),

  listBookmarks: ({ limit, ...q }: BookmarkQuery = {}) =>
    request<BookmarkList>("GET", `/api/bookmarks${query({ ...q, limit: limit?.toString() })}`),
  getBookmark: (id: string) => request<{ bookmark: Bookmark }>("GET", `/api/bookmarks/${encodeURIComponent(id)}`),
  editBookmark: (id: string, change: { title?: string; summary?: string; note?: string; tags?: string[] }) =>
    request<{ bookmark: Bookmark }>("PATCH", `/api/bookmarks/${encodeURIComponent(id)}`, change),
  deleteBookmark: (id: string) => request<{ deleted: true }>("DELETE", `/api/bookmarks/${encodeURIComponent(id)}`),

  search: (q: string) => request<SearchResult>("GET", `/api/search${query({ q })}`),

  pushKey: () => request<{ key: string }>("GET", "/api/push/key"),
  subscribePush: (subscription: PushSubscriptionJSON) => request<{ ok: true }>("POST", "/api/push/subscriptions", subscription),
  unsubscribePush: (endpoint: string) => request<{ ok: true }>("DELETE", "/api/push/subscriptions", { endpoint }),
};
