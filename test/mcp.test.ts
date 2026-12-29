import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { expect, it } from "vitest";
import { jottoss, runCron, titles } from "./helpers";
import { delivery, deviceMemo } from "./memo-helpers";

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
      "add_memo",
      "add_project",
      "add_task",
      "edit_memo",
      "get_memo",
      "get_stats",
      "get_task",
      "get_weekly_review",
      "list_events",
      "list_memos",
      "list_projects",
      "list_tags",
      "list_tasks",
      "memo_to_task",
      "search",
      "skip_occurrence",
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
  // 今週捨てた件数は本人の操作だけを数える（plans/claude-actor/decisions.md の A4）
  expect(sorted.data.dropped_this_week).toBe(0);
  expect((await call("get_task", { id: review.data.tasks[0].id })).data.task.status).toBe("dropped");
});

it("MCP の入口も Access の認証を通らなければ開けない", async () => {
  const access = { AUTH_MODE: "access", ACCESS_TEAM_DOMAIN: "example.cloudflareaccess.com", ACCESS_AUD: "test-aud" };
  const jt = jottoss("2026-12-15T01:00:00Z", { env: access });
  await expect(connect(jt)).rejects.toThrow();
  const res = await jt.fetch("https://jottoss.test/mcp", { method: "POST", body: "{}", headers: { "content-type": "application/json" } });
  expect(res.status).toBe(401);
});

it("Claude は MCP でメモを入れ、探し、直し、タスクにできる", async () => {
  const jt = jottoss("2026-12-21T01:00:00Z");
  const { call } = await connect(jt);
  await jt.call("POST", "/api/sync", {
    cursor: 0,
    changes: [
      deviceMemo("phone-1", { body: "チェーンオイルの銘柄", sourceApp: "com.android.chrome" }),
      deviceMemo("phone-2", { body: "送った記事", createdAt: 2000, deliveries: [delivery("d1", "SENT", { sentAt: 2000 })] }),
    ],
  });

  const added = await call("add_memo", { body: "自転車のチェーンを清掃する\n日曜にやる" });
  expect(added.data.memo).toMatchObject({ source_app: "Claude", entry_point: "WEB", archived_at: null });
  const id: string = added.data.memo.id;

  const listed = await call("list_memos");
  expect(listed.data.memos.map((m: Json) => m.body)).toEqual(["自転車のチェーンを清掃する\n日曜にやる", "送った記事", "チェーンオイルの銘柄"]);
  expect(listed.data.memos[1].deliveries).toEqual([{ destination: "ノート", status: "SENT", last_error: null }]);

  // 末尾6文字で指定できる。
  const edited = await call("edit_memo", { id: id.slice(-6), body: "自転車のチェーンを清掃する\n土曜にやる" });
  expect(edited.data.memo.body).toBe("自転車のチェーンを清掃する\n土曜にやる");
  expect((await call("edit_memo", { id: "phone-2", body: "直す" })).text).toBe("送信を始めたメモは変えられない");
  // タグは送信を始めたメモにも付けられ、タグで絞り込める。
  expect((await call("edit_memo", { id: "phone-2", tags: ["読む"] })).data.memo.tags).toEqual(["読む"]);
  expect((await call("list_memos", { tag: "読む" })).data.memos.map((m: Json) => m.id)).toEqual(["phone-2"]);
  expect((await call("add_memo", { body: "タグ付きのメモ", tags: ["読む"] })).data.memo.tags).toEqual(["読む"]);

  const task = await call("memo_to_task", { id });
  expect(task.data).toMatchObject({ created: true, task: { title: "自転車のチェーンを清掃する", source_memo_id: id } });

  const found = await call("search", { query: "チェーン" });
  expect(found.data.memos.map((m: Json) => m.id).sort()).toEqual([id, "phone-1"].sort());
  expect(found.data.tasks.map((t: Json) => t.title)).toEqual(["自転車のチェーンを清掃する"]);

  expect((await call("get_memo", { id: "nothing" })).isError).toBe(true);

  // Claude が入れたメモは、端末の同期にも出る。
  const synced = await jt.call("POST", "/api/sync", { cursor: 0, changes: [] });
  expect(synced.body.changes.map((m: Json) => m.id)).toContain(id);
});

it("Claude は MCP で繰り返しのタスクを入れ、完了にして次の回を受け取り、これから出る回を見られる", async () => {
  const jt = jottoss("2026-12-29T01:00:00Z");
  const { call } = await connect(jt);
  const added = await call("add_task", { title: "洗車", hard_due: "2026-12-26", recurrence: { unit: "week", interval: 2, weekdays: [6] } });
  expect(added.data.task).toMatchObject({ hard_due: "2026-12-26", recurrence_label: "2週間ごとの土曜" });

  const done = await call("update_task", { id: added.data.task.id, status: "done" });
  expect(done.data.next).toMatchObject({ title: "洗車", hard_due: "2027-01-09", project: null });
  expect((await call("list_tasks")).data).toMatchObject({ tasks: [], upcoming_count: 1 });
  expect((await call("list_tasks", { upcoming: true })).data.tasks).toHaveLength(1);

  const stopped = await call("update_task", { id: done.data.next.id, recurrence: null });
  expect(stopped.data.task).toMatchObject({ recurrence: null, hard_due: "2027-01-09" });
  expect((await call("add_task", { title: "だめ", recurrence: { unit: "week", interval: 2, basis: "completion", weekdays: [6] } })).isError).toBe(true);
});

it("Claude は MCP で、週ごとの統計と、自分の操作の記録を読める", async () => {
  const jt = jottoss("2026-12-15T01:00:00Z");
  const { call } = await connect(jt);
  const mine = (await jt.add("本人が入れたもの")).body.task;
  const task = (await call("add_task", { title: "Claude が入れたもの" })).data.task;
  await call("update_task", { id: task.id.slice(-6), title: "Claude が直したもの" });

  const stats = (await call("get_stats", { weeks: 1 })).data.weeks;
  expect(stats).toHaveLength(1);
  expect(stats[0].added).toEqual({ user: 1, claude: 1, cron: 0 });

  const events = (await call("list_events", { by: "claude" })).data.events;
  expect(events.map((e: Json) => e.kind)).toEqual(["edited", "created"]);
  expect(events[0].changes).toEqual({ title: { from: "Claude が入れたもの", to: "Claude が直したもの" } });
  expect((await call("list_events", { task: mine.id.slice(-6) })).data.events).toMatchObject([{ kind: "created", actor: "user" }]);
});

it("Claude は MCP で、繰り返しの回を飛ばし、元に戻せる", async () => {
  const jt = jottoss("2026-12-01T01:00:00Z");
  const { call } = await connect(jt);
  const task = (await call("add_task", { title: "燃えるごみ", recurrence: { unit: "week", weekdays: [4] }, show_from: undefined })).data.task;

  expect((await call("skip_occurrence", { id: task.id.slice(-6) })).data.task.soft_target).toBe("2026-12-10");
  expect((await call("skip_occurrence", { id: task.id, undo: true })).data.task.soft_target).toBe("2026-12-03");
  const once = (await call("add_task", { title: "年賀状を出す", show_from: "2026-12-20" })).data.task;
  expect(once.show_from).toBe("2026-12-20");
  expect((await call("skip_occurrence", { id: once.id })).isError).toBe(true);
  expect((await call("update_task", { id: once.id, show_from: null })).data.task.show_from).toBeNull();
});
