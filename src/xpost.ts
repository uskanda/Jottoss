// X のポストを読む。端末がポストを共有したとき、画像・動画・リンク先を取り込むために使う。
// Quik の server/src/x/ から、FxTwitter で読む部分を引き継いだ。読み取り用のアカウントで読む twscrape は
// Workers では動かないので、ここには持たない（plans/phase3-memos/decisions.md）。

import type { XMediaDto, XPostDto, XPostResponse, XPostSource } from "./memo-contract";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/** 読めたポストをキャッシュする長さ。 */
const POST_TTL_MS = 7 * DAY_MS;
/** 読めなかった（PERMANENT の）ポストをキャッシュする長さ。 */
const MISS_TTL_MS = 6 * HOUR_MS;

const ENDPOINT = "https://api.fxtwitter.com/status";
const TIMEOUT_MS = 10_000;

/**
 * 1つの手段でポストを読んだ結果。
 * - missing: その手段が、ポストはない（削除された、非公開）と答えた
 * - failed: 通信の失敗、回数の上限、障害、読めない応答
 */
export type SourceResult = { kind: "post"; post: XPostDto } | { kind: "missing"; message: string } | { kind: "failed"; message: string };

/** ポストを1件読む。失敗しても投げずに、結果で返す。 */
export type PostSource = (id: string) => Promise<SourceResult>;

export const isPostId = (id: string) => /^\d{1,19}$/.test(id);

/** キャッシュ、FxTwitter の順に試し、失敗の種類を決める。 */
export async function readXPost(db: D1Database, source: PostSource, id: string, now: number): Promise<XPostResponse> {
  if (!isPostId(id)) return { failure: "PERMANENT", message: "ポストのidが正しくない" };
  const cached = await lookup(db, id, now);
  if (cached) return cached;
  const result = await source(id);
  if (result.kind === "post") return store(db, id, result.post, "fxtwitter", now);
  // ないと答えたものは、取り込み直しても変わらない。通信の失敗は後で取り込み直す。
  if (result.kind === "missing") return miss(db, id, result.message, now);
  return { failure: "TEMPORARY", message: result.message };
}

type Row = { post: string | null; source: string | null; message: string | null; fetched_at: number };

async function lookup(db: D1Database, id: string, at: number): Promise<XPostResponse | null> {
  const row = await db.prepare("SELECT post, source, message, fetched_at FROM x_post WHERE id = ?").bind(id).first<Row>();
  if (!row) return null;
  if (row.post !== null) {
    return at - row.fetched_at < POST_TTL_MS ? { post: JSON.parse(row.post) as XPostDto, source: row.source as XPostSource } : null;
  }
  return at - row.fetched_at < MISS_TTL_MS ? { failure: "PERMANENT", message: row.message ?? "ポストを読めない" } : null;
}

async function store(db: D1Database, id: string, post: XPostDto, source: XPostSource, at: number): Promise<XPostResponse> {
  await db
    .prepare("INSERT OR REPLACE INTO x_post (id, post, source, message, fetched_at) VALUES (?, ?, ?, NULL, ?)")
    .bind(id, JSON.stringify(post), source, at)
    .run();
  return { post, source };
}

async function miss(db: D1Database, id: string, message: string, at: number): Promise<XPostResponse> {
  await db.prepare("INSERT OR REPLACE INTO x_post (id, post, source, message, fetched_at) VALUES (?, NULL, NULL, ?, ?)").bind(id, message, at).run();
  return { failure: "PERMANENT", message };
}

/** 期限の過ぎたキャッシュを消す。毎日の Cron で呼ぶ。 */
export async function purgeXCache(db: D1Database, now: number): Promise<void> {
  await db
    .prepare("DELETE FROM x_post WHERE (post IS NOT NULL AND fetched_at <= ?) OR (post IS NULL AND fetched_at <= ?)")
    .bind(now - POST_TTL_MS, now - MISS_TTL_MS)
    .run();
}

// --- FxTwitter ---

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

/** FxTwitter（api.fxtwitter.com）でポストを読む。ログインは要らない。 */
export function fxTwitter(fetchFn: Fetch = (url, init) => fetch(url, init)): PostSource {
  return async (id) => {
    let response: Response;
    try {
      response = await fetchFn(`${ENDPOINT}/${id}`, {
        headers: { accept: "application/json", "user-agent": "memo-import/1.0" },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      return { kind: "failed", message: `FxTwitterに接続できない: ${error instanceof Error ? error.message : String(error)}` };
    }
    const status = response.status;
    if (status === 401 || status === 403 || status === 404) {
      return { kind: "missing", message: `FxTwitterで読めない（HTTP ${status}。削除されたか、非公開）` };
    }
    if (status !== 200) return { kind: "failed", message: `FxTwitterが失敗を返した（HTTP ${status}）` };
    const body: unknown = await response.json().catch(() => null);
    const post = fromFxTwitter(body, id);
    return post ? { kind: "post", post: withDetails(post, body) } : { kind: "failed", message: "FxTwitterの応答を読めない" };
  };
}

/**
 * 取り込みがメディアに使う任意の項目を足す。ポストの本文、書いた人、動画と GIF の静止画の URL である。
 * 応答に無い項目は付けない。端末はこれらを読まない。
 */
function withDetails(post: XPostDto, body: unknown): XPostDto {
  const tweet = isRecord(body) && isRecord(body.tweet) ? body.tweet : {};
  const author = isRecord(tweet.author) ? tweet.author : {};
  const all = isRecord(tweet.media) ? records(tweet.media.all) : [];
  // 静止画は、media のキーで動画に結び付ける。キーの作り方は fromMedia と同じにする。
  const thumbnails = new Map<string, string>();
  all.forEach((item, index) => {
    const url = text(item.thumbnail_url);
    if ((item.type === "video" || item.type === "gif") && url && isTwimg(url)) thumbnails.set(mediaKey(item.type, item.id, post.id, index), url);
  });
  const details: Pick<XPostDto, "text" | "authorName" | "authorHandle"> = {};
  const written = text(tweet.text);
  if (written) details.text = written;
  const name = text(author.name);
  if (name) details.authorName = name;
  const handle = text(author.screen_name);
  if (handle) details.authorHandle = handle;
  return {
    ...post,
    media: post.media.map((item) => (thumbnails.has(item.key) ? { ...item, thumbnailUrl: thumbnails.get(item.key)! } : item)),
    ...details,
  };
}

/** FxTwitter の応答を端末の形にする。ポストを持たない応答なら null。端末と同じ3つの項目だけを返す。 */
export function fromFxTwitter(body: unknown, id: string): XPostDto | null {
  if (!isRecord(body) || !isRecord(body.tweet)) return null;
  const tweet = body.tweet;
  const all = isRecord(tweet.media) ? records(tweet.media.all) : [];
  const facets = isRecord(tweet.raw_text) ? records(tweet.raw_text.facets) : [];
  return {
    id,
    media: all.map((item, index) => fromMedia(item, id, index)).filter((item) => item !== null),
    links: links(
      facets.filter((facet) => facet.type === "url").map((facet) => facet.replacement),
      id,
    ),
  };
}

// mosaic_photo は FxTwitter が複数の画像から作る合成画像で、ポストの画像ではないので除く。
function fromMedia(item: Record<string, unknown>, postId: string, index: number): XMediaDto | null {
  const url = text(item.url);
  switch (item.type) {
    case "photo":
      return url ? media(mediaKey("photo", item.id, postId, index), false, [url]) : null;
    case "video":
    case "gif":
      return media(mediaKey(item.type, item.id, postId, index), true, mp4s(item, url));
    default:
      return null;
  }
}

/** 動画の MP4 をビットレートの高い順に。ストリーミングの m3u8 は除く。 */
function mp4s(item: Record<string, unknown>, url: string | null): string[] {
  const formats = records(item.formats)
    .filter((format) => format.container === "mp4" && typeof format.url === "string")
    .sort((a, b) => bitrate(b) - bitrate(a))
    .map((format) => format.url as string);
  if (formats.length > 0) return formats;
  return url && /\.mp4(?:$|\?)/.test(url) ? [url] : [];
}

const bitrate = (format: Record<string, unknown>) => (typeof format.bitrate === "number" ? format.bitrate : 0);

/** 端末が取得してよい URL。https の twimg.com とその下に限る。 */
function isTwimg(url: string): boolean {
  try {
    const { protocol, hostname } = new URL(url);
    return protocol === "https:" && (hostname === "twimg.com" || hostname.endsWith(".twimg.com"));
  } catch {
    return false;
  }
}

const PREFIX = { photo: "3", video: "7", gif: "16" } as const;

/** X API の media_key と同じ形のキー。読み取りの手段を変えても、端末が同じ画像を2回加えないためである。 */
function mediaKey(type: keyof typeof PREFIX, mediaId: unknown, postId: string, index: number): string {
  const id = typeof mediaId === "string" && /^\d{1,19}$/.test(mediaId) ? mediaId : `${postId}_${index}`;
  return `${PREFIX[type]}_${id}`;
}

/** 画像か動画。取得してよい URL が1つもなければ、加えない。 */
function media(key: string, video: boolean, urls: string[]): XMediaDto | null {
  const kept = [...new Set(urls.filter(isTwimg))];
  return kept.length > 0 ? { key, video, urls: kept } : null;
}

const OWN_MEDIA = /\/status\/\d+\/(?:photo|video)\/\d+$/;
const X_POST = /^https?:\/\/(?:(?:www|mobile)\.)?(?:x|twitter)\.com\/(?:[^/]+|i(?:\/web)?)\/status\/(\d+)/;

/** リンク先の URL。ポスト自身と、その画像や動画を指す URL、重複を除く。 */
function links(urls: unknown[], postId: string): string[] {
  const kept = urls
    .filter((url): url is string => typeof url === "string" && /^https?:\/\//.test(url))
    .filter((url) => !OWN_MEDIA.test(url) && X_POST.exec(url)?.[1] !== postId);
  return [...new Set(kept)];
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

const records = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? value.filter(isRecord) : []);

const text = (value: unknown): string | null => (typeof value === "string" ? value : null);
