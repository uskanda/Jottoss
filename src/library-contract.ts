// メディア（画像と動画）とブックマーク（Web ページ）の API の型。形と決まりは plans/media-bookmarks/api.md にある。
// 取り込みのプログラム（jottoss-server-actions）と PWA（web/src/lib/types.ts）が同じ形を読む。変えるときは両方を直す。

/** メディアの実体の上限（100MB）。Cloudflare が1回の要求で受ける大きさに合わせている。 */
export const MAX_MEDIA_BYTES = 104_857_600;
/** サムネイルの上限（5MB）。 */
export const MAX_THUMBNAIL_BYTES = 5_242_880;

export const URL_MAX = 2000;
export const TITLE_MAX = 300;
export const SUMMARY_MAX = 2000;
export const NOTE_MAX = 10_000;
export const FILE_NAME_MAX = 200;

/** 一覧で返す件数の既定と上限。 */
export const MEDIA_LIMIT = 60;
export const BOOKMARK_LIMIT = 50;
export const LIST_MAX = 200;

export type MediaKind = "image" | "video";

/**
 * 一覧の並び。newest は `createdAt` の新しい順、oldest は古い順、title はタイトルの順である。
 * タイトルの順は英字の大小を区別せず、タイトルの無いものを最後に置く。
 */
export const LIBRARY_SORTS = ["newest", "oldest", "title"] as const;
export type LibrarySort = (typeof LIBRARY_SORTS)[number];

export type ThumbnailDto = { mimeType: string; sizeBytes: number };

/** 日時はすべて Unix 時刻のミリ秒。 */
export type MediaDto = {
  id: string;
  /** 実体。まだ届いていなければ null。kind は mimeType から決まる。 */
  file: { kind: MediaKind; mimeType: string; fileName: string; sizeBytes: number } | null;
  /** 一覧に出す小さい画像。無ければ null。 */
  thumbnail: ThumbnailDto | null;
  /** 実体の取得元の URL。同じ URL のメディアは1件だけ持つ。 */
  sourceUrl: string | null;
  /** 実体が載っていたページの URL（X のポストなど）。 */
  pageUrl: string | null;
  title: string;
  /** 補足文。 */
  note: string;
  /** タグの名前（名前の順）。 */
  tags: string[];
  /** tags のうち、LLM が付けたもの。 */
  llmTags: string[];
  /** 元のメモの id。メモが消えていれば null。 */
  sourceMemoId: string | null;
  createdAt: number;
  /** 項目、タグ、実体、サムネイルのどれかを最後に変えた日時。 */
  updatedAt: number;
};

export type BookmarkDto = {
  id: string;
  /** 同じ URL のブックマークは1件だけ持つ。 */
  url: string;
  title: string;
  /** 要約文。 */
  summary: string;
  /** 補足文。 */
  note: string;
  thumbnail: ThumbnailDto | null;
  tags: string[];
  llmTags: string[];
  sourceMemoId: string | null;
  createdAt: number;
  updatedAt: number;
};

// --- 要求と応答 ---

/** `POST /api/media`。201 は新しく作った、200 はすでにあるものを返した。 */
export type CreateMediaResponse = { media: MediaDto; created: boolean };
/** `GET /api/media?q=…&tag=…&kind=…&sourceUrl=…&memoId=…&sort=…&limit=…&cursor=…` */
export type MediaListResponse = { media: MediaDto[]; nextCursor: string | null };
/** `GET`・`PATCH /api/media/:id`、タグ・実体・サムネイルを変える API。 */
export type MediaResponse = { media: MediaDto };

/** `POST /api/bookmarks` */
export type CreateBookmarkResponse = { bookmark: BookmarkDto; created: boolean };
/** `GET /api/bookmarks?q=…&tag=…&url=…&memoId=…&sort=…&limit=…&cursor=…` */
export type BookmarkListResponse = { bookmarks: BookmarkDto[]; nextCursor: string | null };
export type BookmarkResponse = { bookmark: BookmarkDto };

/** `DELETE /api/media/:id`、`DELETE /api/bookmarks/:id` */
export type DeleteLibraryResponse = { deleted: true };
