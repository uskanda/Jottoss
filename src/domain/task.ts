export const TASK_STATUSES = ["active", "dormant", "someday", "done", "dropped"] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export type Actor = "user" | "cron";

export type Task = {
  id: string;
  title: string;
  memo: string | null;
  status: TaskStatus;
  hard_due: string | null; // YYYY-MM-DD (Asia/Tokyo)
  soft_target: string | null; // YYYY-MM-DD (Asia/Tokyo)
  last_touched_at: string; // ISO 8601 UTC。本人の操作でだけ進む
  created_at: string;
  updated_at: string;
};

export type TaskFields = Pick<Task, "title" | "memo" | "hard_due" | "soft_target">;

export function isTaskStatus(value: unknown): value is TaskStatus {
  return TASK_STATUSES.includes(value as TaskStatus);
}
