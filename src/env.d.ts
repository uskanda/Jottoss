declare namespace Cloudflare {
  interface Env {
    DB: D1Database;
    /** メモの添付の実体。 */
    FILES: R2Bucket;
    DORMANT_DAYS?: string;
    AI?: Ai;
    AI_MODEL?: string;
    TAG_SUGGESTIONS?: string;
    AUTH_MODE?: string;
    ACCESS_TEAM_DOMAIN?: string;
    ACCESS_AUD?: string;
    /** 今やるの読み取り専用の一覧（/api/feed/now）だけを守る Access のアプリの AUD タグ。 */
    FEED_ACCESS_AUD?: string;
    GOOGLE_CLIENT_ID?: string;
    GOOGLE_CLIENT_SECRET?: string;
    GOOGLE_REFRESH_TOKEN?: string;
    GOOGLE_CALENDAR_ID?: string;
    VAPID_KEY?: string;
    PUSH_SUBJECT?: string;
    /** メモの転送の設定（JSON）。秘密の値として置く。docs/forwarding.md。 */
    FORWARDING?: string;
  }
}

type Env = Cloudflare.Env;
