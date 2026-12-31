import { createApp } from "./app";
import type { Calendar } from "./calendar";
import { DAILY_CRON, runDaily } from "./daily";
import { BACKUP_CRON, runBackup } from "./export";
import { runWeeklyPush } from "./notify";
import { webPusher } from "./webpush";
import { googleCalendar, googleConfig } from "./google";
import { DEFAULT_MODEL, workersAiSuggester } from "./suggest";
import { FORWARD_CRON, forwarderFromEnv, runForwarding } from "./forwarding";

// Google の設定がそろっていればカレンダーへ同期する。欠けていれば同期しない。
// アクセストークンを要求をまたいで使い回すため、同じ設定のあいだは同じものを返す。
let cached: { key: string; calendar: Calendar } | null = null;

function calendarFor(env: Env): Calendar | null {
  const config = googleConfig(env);
  if (!config) return null;
  const key = JSON.stringify(config);
  if (cached?.key !== key) cached = { key, calendar: googleCalendar(config) };
  return cached.calendar;
}

// 鍵がなければ通知しない。
function pusherFor(env: Env) {
  return env.VAPID_KEY ? webPusher(env.VAPID_KEY, env.PUSH_SUBJECT || "https://jottoss.uskan.dev") : null;
}

const app = createApp({
  now: () => new Date(),
  random: Math.random,
  // AI のバインドがあり、TAG_SUGGESTIONS が off でなければ Workers AI で提案する。
  suggester: (env) =>
    env.AI && env.TAG_SUGGESTIONS !== "off" ? workersAiSuggester(env.AI, env.AI_MODEL || DEFAULT_MODEL) : null,
  calendar: calendarFor,
});

export default {
  fetch: app.fetch,
  async scheduled(controller, env, ctx) {
    const now = new Date(controller.scheduledTime);
    // Cron は4つある（wrangler.toml）。毎日の処理、バックアップ、転送、週次レビューの通知。
    if (controller.cron === DAILY_CRON) ctx.waitUntil(runDaily(env, now, calendarFor(env)));
    else if (controller.cron === BACKUP_CRON) ctx.waitUntil(runBackup(env.DB, env.FILES, now));
    else if (controller.cron === FORWARD_CRON) ctx.waitUntil(runForwarding({ db: env.DB, files: env.FILES }, forwarderFromEnv(env), now.getTime()));
    else ctx.waitUntil(runWeeklyPush(env, now, pusherFor(env)));
  },
} satisfies ExportedHandler<Env>;
