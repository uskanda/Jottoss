import { createApp } from "./app";

const app = createApp({ now: () => new Date(), random: Math.random });

export default {
  fetch: app.fetch,
  async scheduled(_controller, _env, _ctx) {},
} satisfies ExportedHandler<Env>;
