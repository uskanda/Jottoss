import { reviewPending } from "./review";

/** 1つの購読へ通知を送る。購読がもう無ければ "gone" を返す。 */
export type Pusher = (subscription: { endpoint: string }) => Promise<"sent" | "gone">;

export type Subscription = { endpoint: string; keys: { p256dh: string; auth: string } };

/** 同じ endpoint の登録は1つにまとめる。鍵が変わっていれば置き換える。 */
export async function subscribe(db: D1Database, sub: Subscription, now: Date): Promise<void> {
  await db
    .prepare(
      `INSERT INTO push_subscription (endpoint, p256dh, auth, created_at) VALUES (?, ?, ?, ?)
       ON CONFLICT (endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth`,
    )
    .bind(sub.endpoint, sub.keys.p256dh, sub.keys.auth, now.toISOString())
    .run();
}

export async function unsubscribe(db: D1Database, endpoint: string): Promise<void> {
  await db.prepare("DELETE FROM push_subscription WHERE endpoint = ?").bind(endpoint).run();
}

/**
 * 週に1回の Cron で動かす。今週見直すものがあるときだけ、登録したすべての端末へ通知する。
 * 見直すものが無い週は黙る。責めない通知にするためである。
 */
export async function runWeeklyPush(env: Env, now: Date, pusher: Pusher | null): Promise<void> {
  if (!pusher || !(await reviewPending(env.DB, now))) return;
  const { results } = await env.DB.prepare("SELECT endpoint FROM push_subscription").all<{ endpoint: string }>();
  for (const { endpoint } of results) {
    try {
      if ((await pusher({ endpoint })) === "gone") await unsubscribe(env.DB, endpoint);
    } catch (error) {
      console.error(`週次レビューの通知に失敗した: ${new URL(endpoint).host}`, error);
    }
  }
}
