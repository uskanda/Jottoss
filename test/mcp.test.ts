import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { expect, it } from "vitest";
import { jottoss, runCron, titles } from "./helpers";

type App = ReturnType<typeof jottoss>;
type Json = Record<string, any>;

// Claude が使うのと同じ MCP のクライアントで、Worker の /mcp に繋ぐ。
// modern は 2026-07-28 版の仕様、legacy はそれより前の initialize で始める版で話す。
async function connect(jt: App, era: "legacy" | "modern" = "legacy", headers: Record<string, string> = {}) {
  const versionNegotiation = era === "modern" ? { mode: { pin: "2026-07-28" } as const } : undefined;
  const client = new Client({ name: "test", version: "1.0.0" }, { versionNegotiation });
  const transport = new StreamableHTTPClientTransport(new URL("https://jottoss.test/mcp"), {
    fetch: jt.fetch,
    requestInit: { headers },
  });
  await client.connect(transport);
  /** ツールを呼び、本文の JSON を返す。失敗したツールは isError と文を返す。 */
  const call = async (name: string, args: Json = {}): Promise<{ isError: boolean; text: string; data: any }> => {
    const result = await client.callTool({ name, arguments: args });
    const text = (result.content as { type: string; text: string }[]).map((c) => c.text).join("\n");
    return { isError: result.isError === true, text, data: result.isError ? null : JSON.parse(text) };
  };
  return { client, call };
}

it.each(["legacy", "modern"] as const)("Claude は MCP（%s）でタスクを入れ、探し、直し、完了にできる", async (era) => {
  const jt = jottoss("2026-12-15T01:00:00Z");
  const { client, call } = await connect(jt, era);

  const tools = (await client.listTools()).tools.map((t) => t.name).sort();
  expect(tools).toEqual(
    [
      "add_project",
      "add_task",
      "get_task",
      "get_weekly_review",
      "list_projects",
      "list_tags",
      "list_tasks",
      "sort_review_task",
      "suggest_tags",
      "update_task",
    ].sort(),
  );

  await call("add_project", { name: "確定申告" });
  const added = await call("add_task", {
    title: "医療費の領収書を集める",
    hard_due: "2027-03-15",
    project: "確定", // 名前の一部でよい
    tags: ["お金"],
  });
  expect(added.data.task).toMatchObject({
    title: "医療費の領収書を集める",
    status: "active",
    hard_due: "2027-03-15",
    project: "確定申告",
    tags: ["お金"],
  });
  await call("add_task", { title: "牛乳を買う" });

  // API から入れたものと同じ1件が見える
  expect(titles(await jt.list("?q=医療費"))).toEqual(["医療費の領収書を集める"]);
  expect((await call("list_tasks", { project: "確定申告" })).data.tasks.map((t: Json) => t.title)).toEqual([
    "医療費の領収書を集める",
  ]);
  expect((await call("list_tasks", { query: "牛乳" })).data.tasks).toHaveLength(1);

  // 一覧に出る末尾6文字で指定できる
  const short = (added.data.task.id as string).slice(-6).toLowerCase();
  const edited = await call("update_task", { id: short, memo: "薬局の分も", hard_due: null, project: null });
  expect(edited.data.task).toMatchObject({ memo: "薬局の分も", hard_due: null, project: null });

  await call("update_task", { id: short, status: "done" });
  expect((await call("list_tasks")).data.tasks.map((t: Json) => t.title)).toEqual(["牛乳を買う"]);
  expect((await call("get_task", { id: short })).data.task.status).toBe("done");
});

it("API が断った操作は、理由の文を付けたツールの失敗として返す", async () => {
  const jt = jottoss("2026-12-15T01:00:00Z");
  const { call } = await connect(jt);

  const noProject = await call("add_task", { title: "行き先の無いタスク", project: "無いプロジェクト" });
  expect(noProject.isError).toBe(true);
  expect(noProject.text).toContain("無いプロジェクト");

  const badDate = await call("add_task", { title: "日付が変", hard_due: "2027-02-30" });
  expect(badDate.isError).toBe(true);
  expect(badDate.text).toContain("hard_due");

  const task = (await call("add_task", { title: "牛乳を買う" })).data.task;
  const backwards = await call("update_task", { id: task.id, status: "dormant" }); // 寝かせは Cron だけが決める
  expect(backwards.isError).toBe(true);

  expect((await call("get_task", { id: "zzzzzz" })).isError).toBe(true);
  expect(titles(await jt.list())).toEqual(["牛乳を買う"]);
});

it("タグは提案までで、承認は本人が行う", async () => {
  const jt = jottoss("2026-12-15T01:00:00Z");
  const { client, call } = await connect(jt);
  const task = (await call("add_task", { title: "住民税を払う" })).data.task;

  const suggested = await call("suggest_tags", { id: task.id, tags: ["お金", "役所"] });
  expect(suggested.data.task).toMatchObject({ tags: [], suggested_tags: ["お金", "役所"] });
  const names = (await client.listTools()).tools.map((t) => t.name);
  expect(names.some((name) => /accept|dismiss/.test(name))).toBe(false);
});

it("週次レビューを MCP で見て仕分けられる", async () => {
  const jt = jottoss("2026-12-01T01:00:00Z");
  const { call } = await connect(jt);
  await call("add_task", { title: "古い本を売る" });
  await runCron("2026-12-09T18:00:00Z"); // 寝かせになる
  jt.setNow("2026-12-14T01:00:00Z"); // 月曜

  const review = await call("get_weekly_review");
  expect(review.data.tasks.map((t: Json) => t.title)).toEqual(["古い本を売る"]);
  const sorted = await call("sort_review_task", { id: review.data.tasks[0].id, action: "drop" });
  expect(sorted.data.dropped_this_week).toBe(1);
  expect((await call("get_task", { id: review.data.tasks[0].id })).data.task.status).toBe("dropped");
});

it("MCP の入口も Access の認証を通らなければ開けない", async () => {
  const access = { AUTH_MODE: "access", ACCESS_TEAM_DOMAIN: "example.cloudflareaccess.com", ACCESS_AUD: "test-aud" };
  const jt = jottoss("2026-12-15T01:00:00Z", { env: access });
  await expect(connect(jt)).rejects.toThrow();
  const res = await jt.fetch("https://jottoss.test/mcp", { method: "POST", body: "{}", headers: { "content-type": "application/json" } });
  expect(res.status).toBe(401);
});
