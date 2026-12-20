import { createApp } from "./app";
import type { Calendar } from "./calendar";
import { runDaily } from "./daily";
import { googleCalendar, googleConfig } from "./google";
import { DEFAULT_MODEL, workersAiSuggester } from "./suggest";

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
    ctx.waitUntil(runDaily(env, new Date(controller.scheduledTime), calendarFor(env)));
  },
} satisfies ExportedHandler<Env>;
