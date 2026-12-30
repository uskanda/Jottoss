import type { DateSuggestion } from "./dateword";
import type { Schedule } from "./recurrence";

export const TASK_STATUSES = ["active", "dormant", "someday", "done", "dropped"] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

/** task_event.actor に入る値。claude は Claude が MCP で行った操作である。 */
export type Actor = "user" | "claude" | "cron";

/** 要求を送ったのが本人か Claude か。Cron の処理には使わない。 */
export type Operator = Exclude<Actor, "cron">;

export type Task = Schedule & {
  id: string;
  title: string;
  memo: string | null;
  status: TaskStatus;
  // hard_due と soft_target は YYYY-MM-DD (Asia/Tokyo)。繰り返しの列と合わせて Schedule にある
  recurrence_label: string | null; // 規則を日本語にした短い文
  previous_task_id: string | null; // 繰り返しの、前の回のタスク
  project_id: string | null; // 0〜1個のプロジェクトに属する
  tags: string[]; // 本人が確定したタグの名前。名前の順
  suggested_tags: string[]; // 承認待ちの提案。承認するまでタグとしては数えない
  date_suggestion: DateSuggestion | null; // タイトルの日付の語から読んだ、期限か目安の候補。本人が付けるまで日付にはしない
  source_memo_id: string | null; // 「ToDoにする」で作ったときの元のメモ（Inbox）の id
  last_touched_at: string; // ISO 8601 UTC。本人の操作でだけ進む（Claude が active に戻したときも進む）
  created_at: string;
  updated_at: string;
};

export type TaskFields = Pick<Task, "title" | "memo" | "hard_due" | "soft_target" | "project_id">;

export function isTaskStatus(value: unknown): value is TaskStatus {
  return TASK_STATUSES.includes(value as TaskStatus);
}

/** 状態を変える操作の出どころ。本人の直接の操作、週次レビューの仕分け、Cron の3つ。 */
export type Mover = "user" | "review" | "cron";

/**
 * 設計ドキュメントの状態遷移表。表に無い遷移は受け付けない。
 * 週次レビューは寝かせ・いつかだけを仕分け、いつかのタスクに「いつか」をもう一度選べる。
 */
export const TRANSITIONS: Record<Mover, Record<TaskStatus, readonly TaskStatus[]>> = {
  user: {
    active: ["someday", "done", "dropped"],
    dormant: ["active", "someday", "done", "dropped"],
    someday: ["active", "done", "dropped"],
    done: ["active"],
    dropped: ["active"],
  },
  review: {
    active: [],
    dormant: ["active", "someday", "dropped"],
    someday: ["active", "someday", "dropped"],
    done: [],
    dropped: [],
  },
  cron: {
    active: ["dormant"],
    dormant: [],
    someday: [],
    done: [],
    dropped: [],
  },
};

declare const checked: unique symbol;

/** 遷移表で許された状態の変更。planMove でしか作れない。 */
export type Move = {
  readonly task_id: string;
  readonly from: TaskStatus;
  readonly to: TaskStatus;
  readonly actor: Actor;
  readonly [checked]: true;
};

export function planMove(
  by: Mover,
  task: Pick<Task, "id" | "status">,
  to: TaskStatus,
  operator: Operator = "user",
): Move | null {
  if (!TRANSITIONS[by][task.status].includes(to)) return null;
  return { task_id: task.id, from: task.status, to, actor: by === "cron" ? "cron" : operator } as Move;
}
