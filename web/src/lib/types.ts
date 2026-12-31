// API の応答の形。サーバーの src/domain/task.ts・src/projects.ts・src/review.ts と合わせる。

export const TASK_STATUSES = ["active", "dormant", "someday", "done", "dropped"] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

/** 繰り返しの各回の日付を入れる欄。 */
export type DateField = "hard_due" | "soft_target";

/** 繰り返しの規則。項目の意味はサーバーの src/domain/recurrence.ts にある。 */
export type Recurrence = {
  unit: "day" | "week" | "month" | "year";
  interval: number;
  basis: "schedule" | "completion";
  /** 月曜が1、日曜が7。 */
  weekdays: number[] | null;
  month: number | null;
  day: number | null;
  anchor: string;
  until: string | null;
  lead_days: number;
  date_field: DateField;
};

/** 送る規則。省いた項目はサーバーが埋める。 */
export type RecurrenceInput = Pick<Recurrence, "unit"> & { [K in Exclude<keyof Recurrence, "unit">]?: Recurrence[K] | null };

export type Task = {
  id: string;
  title: string;
  memo: string | null;
  status: TaskStatus;
  hard_due: string | null;
  soft_target: string | null;
  recurrence: Recurrence | null;
  /** 規則を短い日本語にしたもの。 */
  recurrence_label: string | null;
  /** 今やるに出し始める日。null はいつも出す。 */
  show_from: string | null;
  project_id: string | null;
  tags: string[];
  suggested_tags: string[];
  /** タイトルの日付の語から読んだ、期限か目安の候補。本人が付けるまで日付にはならない。 */
  date_suggestion: { field: DateField; date: string; phrase: string } | null;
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
export type BackupStatus = { latest: string | null; stale: boolean };
export type WeeklyReview = { week: string; tasks: ReviewItem[]; dropped_this_week: number; backup?: BackupStatus };

export type TaskChange = Partial<Pick<Task, "title" | "memo" | "hard_due" | "soft_target" | "show_from" | "project_id" | "status" | "tags">> & {
  recurrence?: RecurrenceInput | null;
};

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
  /** 送った側。サーバーの送信待ちはメモを止めない。 */
  origin?: "DEVICE" | "SERVER";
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

/** `mediaCounts` と `bookmarkCounts` は、メモの id から、そのメモで作ったメディアとブックマークの数を引く表。0件のメモは載らない。 */
export type MemoList = {
  memos: Memo[];
  taskIds: MemoTaskIds;
  mediaCounts: Record<string, number>;
  bookmarkCounts: Record<string, number>;
};

// メディア（画像と動画）とブックマーク（Web ページ）。サーバーの src/library-contract.ts と合わせる。日時は Unix 時刻のミリ秒。

export type MediaKind = "image" | "video";

/** 一覧の並び。新しい順、古い順、タイトルの順である。 */
export type LibrarySort = "newest" | "oldest" | "title";

export type Thumbnail = { mimeType: string; sizeBytes: number };

export type Media = {
  id: string;
  /** 実体。一覧に出るものには必ずある。 */
  file: { kind: MediaKind; mimeType: string; fileName: string; sizeBytes: number } | null;
  /** 一覧に出す小さい画像。無ければ null。 */
  thumbnail: Thumbnail | null;
  /** 実体の取得元の URL。 */
  sourceUrl: string | null;
  /** 実体が載っていたページの URL（X のポストなど）。 */
  pageUrl: string | null;
  title: string;
  /** 補足文。 */
  note: string;
  tags: string[];
  /** tags のうち、取り込みのときに LLM が付けたもの。 */
  llmTags: string[];
  /** 元のメモの id。メモが消えていれば null。 */
  sourceMemoId: string | null;
  createdAt: number;
  updatedAt: number;
};

export type Bookmark = {
  id: string;
  url: string;
  title: string;
  /** 要約文。 */
  summary: string;
  /** 補足文。 */
  note: string;
  thumbnail: Thumbnail | null;
  tags: string[];
  llmTags: string[];
  sourceMemoId: string | null;
  createdAt: number;
  updatedAt: number;
};

export type MediaList = { media: Media[]; nextCursor: string | null };
export type BookmarkList = { bookmarks: Bookmark[]; nextCursor: string | null };

export type SearchResult = { tasks: Task[]; memos: Memo[]; media: Media[]; bookmarks: Bookmark[] };
