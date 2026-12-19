import { createApp } from "./app";
import { runDormancy } from "./dormancy";

const app = createApp({ now: () => new Date(), random: Math.random });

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
