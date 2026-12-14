import { Hono } from "hono";

export type Deps = {
  now: () => Date;
  random: () => number;
};

export function createApp(_deps: Deps) {
  const app = new Hono<{ Bindings: Env }>();
  return app;
}
