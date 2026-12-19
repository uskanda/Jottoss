import { createApp } from "./app";
import { runDormancy } from "./dormancy";
import { DEFAULT_MODEL, workersAiSuggester } from "./suggest";

const app = createApp({
  now: () => new Date(),
  random: Math.random,
  // AI のバインドがあり、TAG_SUGGESTIONS が off でなければ Workers AI で提案する。
  suggester: (env) =>
    env.AI && env.TAG_SUGGESTIONS !== "off" ? workersAiSuggester(env.AI, env.AI_MODEL || DEFAULT_MODEL) : null,
});

export default {
  fetch: app.fetch,
  async scheduled(controller, env, ctx) {
    ctx.waitUntil(runDormancy(env.DB, new Date(controller.scheduledTime), dormantDays(env)));
  },
} satisfies ExportedHandler<Env>;

function dormantDays(env: Env): number {
  const days = Number(env.DORMANT_DAYS ?? "7");
  if (!Number.isInteger(days) || days < 1) {
    throw new Error(`DORMANT_DAYS は1以上の整数にする: ${env.DORMANT_DAYS}`);
  }
  return days;
}
