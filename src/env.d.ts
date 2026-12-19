declare namespace Cloudflare {
  interface Env {
    DB: D1Database;
    DORMANT_DAYS?: string;
    AI?: Ai;
    AI_MODEL?: string;
    TAG_SUGGESTIONS?: string;
    AUTH_MODE?: string;
    ACCESS_TEAM_DOMAIN?: string;
    ACCESS_AUD?: string;
  }
}

type Env = Cloudflare.Env;
