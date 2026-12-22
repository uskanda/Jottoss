import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { env } from "cloudflare:workers";
import { expect, it } from "vitest";
import { jottoss, runCron, titles } from "./helpers";

// Claude が MCP で変えたタスクを、本人の操作と分けて記録する。決定は plans/claude-actor/decisions.md にある。

type App = ReturnType<typeof jottoss>;

async function claude(jt: App) {
  const client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL("https://jottoss.test/mcp"), { fetch: jt.fetch }));
  return async (name: string, args: Record<string, unknown> = {}) => {
    const result = await client.callTool({ name, arguments: args });
    const text = (result.content as { text: string }[]).map((c) => c.text).join("\n");
    if (result.isError) throw new Error(text);
    return JSON.parse(text);
  };
}

async function events(taskId: string) {
  const { results } = await env.DB.prepare("SELECT kind, to_status, actor FROM task_event WHERE task_id = ? ORDER BY rowid")
    .bind(taskId)
    .all<{ kind: string; to_status: string | null; actor: string }>();
  return results.map((e) => `${e.kind}${e.to_status ? `:${e.to_status}` : ""} ${e.actor}`);
}

it("Claude の操作は actor が claude になり、本人の操作は user のまま残る", async () => {
  const jt = jottoss("2026-12-01T01:00:00Z");
  const call = await claude(jt);

  const { task } = await call("add_task", { title: "Claude が入れたタスク" });
  await call("update_task", { id: task.id, memo: "メモを足した" });
  await call("update_task", { id: task.id, status: "done" });
  await jt.patch(task.id, { status: "active" });

  expect(await events(task.id)).toEqual([
    "created:active claude",
    "edited claude",
    "status_changed:done claude",
    "status_changed:active user",
  ]);
});

it("Claude が直しただけのタスクは、本人が最後に触った日から数えて寝かせに移る", async () => {
  const jt = jottoss("2026-12-01T01:00:00Z"); // 東京 12-01 10:00
  const { body } = await jt.add("本人が入れたタスク");
  const call = await claude(jt);

  jt.setNow("2026-12-06T01:00:00Z");
  await call("update_task", { id: body.task.id, memo: "Claude が足したメモ" });

  await runCron("2026-12-07T18:00:00Z"); // 東京 12-08 03:00。本人が入れてから7日目
  expect(titles(await jt.list("?status=dormant"))).toEqual(["本人が入れたタスク"]);
});

it("Claude が寝かせから戻したタスクは、翌日の寝かせ処理で寝かせに戻らない", async () => {
  const jt = jottoss("2026-12-01T01:00:00Z");
  const { body } = await jt.add("戻すタスク");
  await runCron("2026-12-07T18:00:00Z");
  const call = await claude(jt);

  jt.setNow("2026-12-08T01:00:00Z");
  await call("update_task", { id: body.task.id, status: "active" });
  await runCron("2026-12-08T18:00:00Z");

  expect(titles(await jt.list())).toEqual(["戻すタスク"]);
});

it("Claude が仕分けたタスクは仕分け済みになるが、今週捨てた件数には数えない", async () => {
  const jt = jottoss("2026-12-01T01:00:00Z");
  await jt.add("Claude が捨てる");
  await jt.add("本人が捨てる");
  await runCron("2026-12-07T18:00:00Z");
  jt.setNow("2026-12-08T01:00:00Z");
  const call = await claude(jt);

  const review = await call("get_weekly_review");
  const id = (title: string) => review.tasks.find((t: { title: string }) => t.title === title).id as string;
  const sorted = await call("sort_review_task", { id: id("Claude が捨てる"), action: "drop" });
  expect(sorted.dropped_this_week).toBe(0);
  expect((await jt.sort(id("本人が捨てる"), "drop")).body.dropped_this_week).toBe(1);

  const after = (await jt.review()).body;
  expect(after.dropped_this_week).toBe(1);
  expect(after.tasks.map((t: { reviewed: boolean }) => t.reviewed)).toEqual([true, true]);
});
