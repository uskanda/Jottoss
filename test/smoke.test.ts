import { env } from "cloudflare:workers";
import { expect, it } from "vitest";

it("D1 にスキーマが入っている", async () => {
  const row = await env.DB.prepare("SELECT count(*) AS n FROM task").first<{ n: number }>();
  expect(row?.n).toBe(0);
});
