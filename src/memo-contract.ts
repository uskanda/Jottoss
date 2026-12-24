// メモ（Inbox）の API の型。Quik の server/src/contract.ts から引き継いだ。
// 端末の SyncWire.kt と同じ形にする。片方を変えたら、もう片方も同じ変更で直す。

export const ENTRY_POINTS = ["SHARE", "WIDGET", "TILE", "APP", "WEB"] as const;
export type EntryPoint = (typeof ENTRY_POINTS)[number];

export const DELIVERY_STATUSES = ["AWAITING_CONFIRMATION", "PENDING", "SENT", "FAILED"] as const;
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];

/** 1ファイルの上限（25MB）。超える添付は端末にだけ残る。 */
export const MAX_ATTACHMENT_BYTES = 26_214_400;

export type AttachmentDto = {
  id: string;
  mimeType: string;
  fileName: string;
  sizeBytes: number;
  /** false は、実体がサーバーになく端末にだけある添付。 */
  stored: boolean;
};

export type DeliveryDto = {
  id: string;
  destinationName: string;
  status: DeliveryStatus;
  lastError: string | null;
  sentAt: number | null;
  /** 送った側。端末が送ったものは DEVICE、サーバーの転送は SERVER。端末から届く送信には無い。 */
  origin?: "DEVICE" | "SERVER";
};

/** 日時はすべて Unix 時刻のミリ秒。 */
export type MemoDto = {
  id: string;
  body: string;
  createdAt: number;
  updatedAt: number;
  entryPoint: string;
  sourceApp: string | null;
  evaluated: boolean;
  archivedAt: number | null;
  deletedAt: number | null;
  attachments: AttachmentDto[];
  deliveries: DeliveryDto[];
  /**
   * タグの名前（名前の順）。サーバーだけが持ち、端末は今は読み飛ばす。端末から届いた値は読まない。
   * 変えると rev は進むが、updatedAt は変わらない。
   */
  tags: string[];
};

// --- 要求と応答 ---

/** `GET /api/memos?view=inbox|archive|all&q=…&tag=…&excludeTag=…&limit=…` */
export type MemoView = "inbox" | "archive";
/**
 * `taskIds` は、ToDo にしたメモの id から、作ったタスクの id を引く表。端末の同期の型には入れない。
 * `mediaCounts` と `bookmarkCounts` は、メモの id から、そのメモで作ったメディアとブックマークの数を引く表。0件のメモは載せない。
 */
export type MemoListResponse = {
  memos: MemoDto[];
  taskIds: Record<string, string>;
  mediaCounts: Record<string, number>;
  bookmarkCounts: Record<string, number>;
};

/** `GET /api/memos/:id`。`taskId` は、このメモから作ったタスクの id。 */
export type MemoDetailResponse = { memo: MemoDto; taskId: string | null };

/** `POST /api/memos`、`PATCH /api/memos/:id`、`DELETE /api/memos/:id/attachments/:attachmentId` */
export type MemoResponse = { memo: MemoDto };

/**
 * `POST /api/memos`。添付は先に `PUT /api/attachments/:id?memoId=<id>` で送る。
 * `sourceApp` は入れたもの（Claude が入れたときは "Claude"）。端末の共有元と同じ欄に入る。
 */
export type CreateMemoRequest = {
  id: string;
  body: string;
  sourceApp?: string;
  tags?: string[];
  /** 記録した入口。省くと WEB。 */
  entryPoint?: EntryPoint;
  /** 記録した時刻。端末が通信できない間に記録したものを後から送るときに付ける。先の時刻は今に丸める。 */
  createdAt?: number;
};

/**
 * `PATCH /api/memos/:id`。どれか1つでよい。`tags` は付け直し。`archived` はアーカイブと、その取り消し。
 * 送信を始めたメモは `tags` と `archived` だけ直せる。
 */
export type EditMemoRequest = { body?: string; tags?: string[]; archived?: boolean };

/** `POST /api/memos/:id/tags`。足すだけ・外すだけ。どちらか一方でよい。応答は `MemoResponse`。 */
export type TagMemoRequest = { add?: string[]; remove?: string[] };

/** `DELETE /api/memos/:id` */
export type DeleteMemoResponse = { deleted: true };

/** `PUT /api/attachments/:id?memoId=…&fileName=…`。本体がファイルで、`content-type` が種類。 */
export type PutAttachmentResponse = { ok: true };

/** `POST /api/sync`。端末だけが使う。 */
export type SyncRequest = { cursor: number; changes: MemoDto[] };
export type SyncResponse = { cursor: number; changes: MemoDto[] };

// --- Xのポスト ---
// 端末の `XPost`（shared の xpost パッケージ）と同じ項目にする。

/**
 * ポストの画像か動画の1つ。`key` は X API の media_key と同じ形。`urls` は取得を試す順。
 * `thumbnailUrl` は動画と GIF の静止画の URL で、取り込みがメディアのサムネイルに使う。端末は読まない。
 */
export type XMediaDto = { key: string; video: boolean; urls: string[]; thumbnailUrl?: string };

/**
 * ポストから取り込むもの。`links` は短縮を解いたリンク先の URL。
 * `text`・`authorName`・`authorHandle` は本文と書いた人で、取り込みがメディアのタイトルと補足文に使う。端末は読まない。
 * 読んだ先の応答に無ければ付かない。
 */
export type XPostDto = { id: string; media: XMediaDto[]; links: string[]; text?: string; authorName?: string; authorHandle?: string };

/** 端末の `XFailure` のうち、サーバーが返すもの。TEMPORARY は後で取り込み直す。 */
export type XReadFailure = "TEMPORARY" | "PERMANENT";

/** ポストを読んだ手段。Quik の Mac のサーバーは twscrape も使った。 */
export type XPostSource = "fxtwitter" | "twscrape";

/** `GET /api/x/posts/:id`。読めなくても HTTP 200 で返す。`message` は端末が利用者に見せる。 */
export type XPostResponse = { post: XPostDto; source: XPostSource } | { failure: XReadFailure; message: string };
