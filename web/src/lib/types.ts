// API の応答の形。サーバーの src/domain/task.ts・src/projects.ts・src/review.ts と合わせる。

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
  /** 「ToDoにする」で作ったときの元のメモの id。 */
  source_memo_id: string | null;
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

// メモ（Inbox）。サーバーの src/memo-contract.ts と合わせる。日時は Unix 時刻のミリ秒。

export type DeliveryStatus = "AWAITING_CONFIRMATION" | "PENDING" | "SENT" | "FAILED";

export type MemoAttachment = {
  id: string;
  mimeType: string;
  fileName: string;
  sizeBytes: number;
  /** false は、実体がサーバーになくスマホにだけある添付。 */
  stored: boolean;
};

export type MemoDelivery = {
  id: string;
  destinationName: string;
  status: DeliveryStatus;
  lastError: string | null;
  sentAt: number | null;
};

export type Memo = {
  id: string;
  body: string;
  createdAt: number;
  updatedAt: number;
  /** 記録した入口。SHARE・WIDGET・TILE・APP・WEB。 */
  entryPoint: string;
  /** 共有元のアプリ。Claude が入れたメモは "Claude"。 */
  sourceApp: string | null;
  evaluated: boolean;
  archivedAt: number | null;
  deletedAt: number | null;
  attachments: MemoAttachment[];
  deliveries: MemoDelivery[];
  /** タグの名前（名前の順）。送信を始めたメモにも付け外しできる。 */
  tags: string[];
};

export type MemoView = "inbox" | "archive";

/** ToDo にしたメモの id から、作ったタスクの id を引く表。 */
export type MemoTaskIds = Record<string, string>;

export type SearchResult = { tasks: Task[]; memos: Memo[] };
