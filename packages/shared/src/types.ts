// API の応答の形。サーバーの src/domain/task.ts・src/projects.ts・src/review.ts と合わせる。
// Web（web/）と Android アプリ（mobile/）の両方が使う。

export const TASK_STATUSES = ["active", "dormant", "someday", "done", "dropped"] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export type Task = {
  id: string;
  title: string;
  memo: string | null;
  status: TaskStatus;
  hard_due: string | null;
  soft_target: string | null;
  project_id: string | null;
  tags: string[];
  suggested_tags: string[];
  last_touched_at: string;
  created_at: string;
  updated_at: string;
};

export type Project = {
  id: string;
  name: string;
  memo: string | null;
  status: "active" | "archived";
  tags: string[];
  active_count: number;
  created_at: string;
  updated_at: string;
};

export type TagCount = { name: string; count: number };

export type ReviewAction = "keep" | "someday" | "drop";
export type ReviewItem = Task & { reviewed: boolean };
export type WeeklyReview = { week: string; tasks: ReviewItem[]; dropped_this_week: number };

export type TaskChange = Partial<Pick<Task, "title" | "memo" | "hard_due" | "soft_target" | "project_id" | "status" | "tags">>;

export type NewTask = { id: string; title: string; project_id: string | null };

export const STATUS_LABEL: Record<TaskStatus, string> = {
  active: "今やる",
  dormant: "寝かせ",
  someday: "いつか",
  done: "完了",
  dropped: "捨てた",
};
