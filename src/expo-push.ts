import { reviewPending } from "./review";

// Android アプリ（Expo）への通知。Expo の通知サービスに頼み、FCM へは向こうが送る。
// https://docs.expo.dev/push-notifications/sending-notifications/

/** トークンの組へ週次レビューの通知を送り、端末から消えたトークンを返す。 */
export type ExpoSender = (tokens: string[]) => Promise<string[]>;

const SEND_URL = "https://exp.host/--/api/v2/push/send";
const BATCH = 100; // 1回の要求で送れる数の上限

export const TOKEN = /^(Exponent|Expo)PushToken\[[^\]\s]+\]$/;

export async function addToken(db: D1Database, token: string, now: Date): Promise<void> {
  await db
    .prepare("INSERT INTO expo_push_token (token, created_at) VALUES (?, ?) ON CONFLICT (token) DO NOTHING")
    .bind(token, now.toISOString())
    .run();
}

export async function removeToken(db: D1Database, token: string): Promise<void> {
  await db.prepare("DELETE FROM expo_push_token WHERE token = ?").bind(token).run();
}

/** Web の通知と同じく、今週見直すものがあるときだけ送る。 */
export async function runWeeklyExpoPush(env: Env, now: Date, sender: ExpoSender): Promise<void> {
  if (!(await reviewPending(env.DB, now))) return;
  const { results } = await env.DB.prepare("SELECT token FROM expo_push_token ORDER BY token").all<{ token: string }>();
  const tokens = results.map((r) => r.token);
  for (let i = 0; i < tokens.length; i += BATCH) {
    try {
      for (const token of await sender(tokens.slice(i, i + BATCH))) await removeToken(env.DB, token);
    } catch (error) {
      console.error("アプリへの週次レビューの通知に失敗した", error);
    }
  }
}

type Ticket = { status: "ok" | "error"; details?: { error?: string } };

export function expoSender(fetcher: typeof fetch = fetch): ExpoSender {
  return async (tokens) => {
    if (tokens.length === 0) return [];
    const res = await fetcher(SEND_URL, {
      method: "POST",
      headers: { accept: "application/json", "content-type": "application/json" },
      body: JSON.stringify(
        tokens.map((to) => ({
          to,
          title: "今週のレビュー",
          body: "寝かせたタスクから、数件だけ見直しませんか。",
          data: { url: "/review" },
          channelId: "weekly-review",
        })),
      ),
    });
    if (!res.ok) throw new Error(`Expo の通知サービスが ${res.status} を返した`);
    const { data } = (await res.json()) as { data: Ticket[] };
    return tokens.filter((_, i) => data[i]?.details?.error === "DeviceNotRegistered");
  };
}
