import { env } from "cloudflare:workers";
import { expect, it } from "vitest";
import { BACKUP_CRON } from "../src/export";
import { jottoss, runCron } from "./helpers";

// 書き出しとバックアップ。決まりは plans/export-backup/decisions.md にある。

const START = "2026-12-01T01:00:00Z"; // 東京 12-01 10:00

it("書き出しは、タスク・出来事・プロジェクト・タグ・メモの行を JSON で返す", async () => {
  const jt = jottoss(START);
  const project = (await jt.call("POST", "/api/projects", { name: "確定申告" })).body.project;
  const task = (await jt.add("書類を集める", { project_id: project.id, tags: ["お金"], hard_due: "2027-03-15" })).body.task;
  await jt.patch(task.id, { status: "done" });
  await jt.call("POST", "/api/memos", { id: "11111111-1111-4111-8111-111111111111", body: "気になった本", tags: ["読む"] });

  const reply = await jt.call("GET", "/api/export");

  expect(reply.status).toBe(200);
  expect(reply.body).toMatchObject({ format: "jottoss-export", version: 1, exported_at: START.replace("Z", ".000Z") });
  const { tables } = reply.body;
  expect(tables.task).toMatchObject([{ id: task.id, title: "書類を集める", status: "done", hard_due: "2027-03-15", project_id: project.id }]);
  expect(tables.task_event.map((e: { kind: string }) => e.kind)).toEqual(["created", "status_changed"]);
  expect(tables.project).toMatchObject([{ name: "確定申告" }]);
  expect(tables.tag.map((t: { name: string }) => t.name).sort()).toEqual(["お金", "読む"]);
  expect(tables.task_tag).toHaveLength(1);
  expect(tables.memo).toMatchObject([{ body: "気になった本" }]);
  expect(tables.memo_tag).toHaveLength(1);
  expect(Object.keys(tables)).toEqual(expect.arrayContaining(["media", "bookmark", "media_tag", "bookmark_tag", "project_tag"]));
  // 端末ごとの通知の鍵は書き出さない。
  expect(tables.push_subscription).toBeUndefined();
});

it("バックアップの Cron は、その日の書き出しを R2 に置く。同じ日に2回動かしても1つである", async () => {
  const jt = jottoss(START);
  await jt.add("バックアップに入るタスク");

  await runCron("2026-12-01T17:30:00Z", BACKUP_CRON); // 東京 12-02 02:30
  await runCron("2026-12-01T19:00:00Z", BACKUP_CRON);

  const list = await jt.call("GET", "/api/backups");
  expect(list.body.backups).toMatchObject([{ date: "2026-12-02" }]);
  expect(list.body.backups[0].size_bytes).toBeGreaterThan(0);
  const backup = await jt.call("GET", "/api/backups/2026-12-02");
  expect(backup.body.tables.task).toMatchObject([{ title: "バックアップに入るタスク" }]);
  expect((await jt.call("GET", "/api/backups/2026-12-03")).status).toBe(404);
  expect((await jt.call("GET", "/api/backups/x")).status).toBe(404);
});

it("バックアップは新しい30個を残し、古いものを消す。添付の実体には触らない", async () => {
  const jt = jottoss(START);
  await env.FILES.put("some-attachment-id", "添付");
  await env.FILES.put("backups/other.txt", "別のファイル");

  for (let day = 1; day <= 31; day++) {
    await runCron(`2026-12-${String(day).padStart(2, "0")}T17:30:00Z`, BACKUP_CRON);
  }
  await runCron("2027-01-01T17:30:00Z", BACKUP_CRON); // 東京 01-02

  const dates = (await jt.call("GET", "/api/backups")).body.backups.map((b: { date: string }) => b.date);
  expect(dates).toHaveLength(30);
  expect(dates[0]).toBe("2027-01-02");
  expect(dates.at(-1)).toBe("2026-12-04");
  expect(await env.FILES.head("some-attachment-id")).not.toBeNull();
  expect(await env.FILES.head("backups/other.txt")).not.toBeNull();
});

it("POST /api/backups は、今すぐ1つ置く", async () => {
  const jt = jottoss(START);
  const made = await jt.call("POST", "/api/backups");
  expect(made.status).toBe(201);
  expect(made.body.backup.date).toBe("2026-12-01");
  expect((await jt.call("GET", "/api/backups")).body.backups).toHaveLength(1);
});

it("毎日の処理は、バックアップを置かない。別の Cron に分けてある", async () => {
  const jt = jottoss(START);
  await runCron("2026-12-01T18:00:00Z");
  expect((await jt.call("GET", "/api/backups")).body.backups).toEqual([]);
});

it("統計とレビューは、バックアップが2日以上前のものしか無いと、止まっていると知らせる", async () => {
  const jt = jottoss(START);
  const status = async () => {
    const stats = (await jt.call("GET", "/api/stats")).body.backup;
    expect((await jt.call("GET", "/api/review")).body.backup).toEqual(stats);
    return stats;
  };
  expect(await status()).toEqual({ latest: null, stale: true });

  await runCron("2026-11-30T17:30:00Z", BACKUP_CRON); // 東京 12-01
  expect(await status()).toEqual({ latest: "2026-12-01", stale: false });

  // 次の日の回が動く前は、前の日のものが最新でよい。
  jt.setNow("2026-12-01T16:00:00Z"); // 東京 12-02 01:00
  expect(await status()).toEqual({ latest: "2026-12-01", stale: false });

  jt.setNow("2026-12-03T01:00:00Z"); // 東京 12-03 10:00。12-02 と 12-03 の回が動いていない
  expect(await status()).toEqual({ latest: "2026-12-01", stale: true });
});
