import type { Bookmark, LibrarySort, Media } from "./types";

// メディアとブックマークの見せ方。

/**
 * 実体とサムネイルの URL。ブラウザは1時間、前の写しを使う。
 * 中身を置き換えると updatedAt が変わるので、URL に付けて古い写しを読まないようにする。
 */
export const mediaFileUrl = (media: Media) => `/api/media/${encodeURIComponent(media.id)}/file?v=${media.updatedAt}`;

/** 一覧のタイルに出す画像。サムネイルがあればそれを、無ければ画像の実体を使う。動画でサムネイルが無ければ null。 */
export function mediaTileUrl(media: Media): string | null {
  if (media.thumbnail) return `/api/media/${encodeURIComponent(media.id)}/thumbnail?v=${media.updatedAt}`;
  return media.file?.kind === "image" ? mediaFileUrl(media) : null;
}

export const bookmarkThumbnailUrl = (bookmark: Bookmark) =>
  bookmark.thumbnail ? `/api/bookmarks/${encodeURIComponent(bookmark.id)}/thumbnail?v=${bookmark.updatedAt}` : null;

/** URL のサイトの名前（example.com）。先頭の www. は落とす。 */
export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

/** 一覧や確かめる文に出す名前。タイトルが無ければ、補足文の頭、ファイルの名前の順に使う。 */
export function mediaName(media: Media, length = 30): string {
  const text = (media.title || media.note).replace(/\s+/g, " ").trim() || media.file?.fileName || "名前のないメディア";
  return text.length > length ? `${text.slice(0, length)}…` : text;
}

/** タイトルが無ければ、サイトの名前を使う。 */
export function bookmarkName(bookmark: Bookmark, length = 30): string {
  const text = bookmark.title.replace(/\s+/g, " ").trim() || hostOf(bookmark.url);
  return text.length > length ? `${text.slice(0, length)}…` : text;
}

export const MEDIA_KIND_LABEL = { image: "画像", video: "動画" } as const;

/**
 * 一覧の並び。label は選ぶ欄に出す名前、lead は「新しい60件を出しています。」の頭の言葉である。
 * 値はサーバーの LIBRARY_SORTS（src/library-contract.ts）と合わせる。
 */
export const LIBRARY_SORTS: Record<LibrarySort, { label: string; lead: string }> = {
  newest: { label: "新しい順", lead: "新しい" },
  oldest: { label: "古い順", lead: "古い" },
  title: { label: "タイトル順", lead: "タイトルの順に" },
};

/** URL の ?sort= を読む。省いたときと知らない値は、新しい順にする。 */
export const parseSort = (value: string | null): LibrarySort => (value !== null && Object.hasOwn(LIBRARY_SORTS, value) ? (value as LibrarySort) : "newest");
