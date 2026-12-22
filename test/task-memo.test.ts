import { expect, it } from "vitest";
import type { Calendar, CalendarEntry } from "../src/calendar";
import { changeIds, ids, memoApp } from "./memo-helpers";

const toMemo = (jt: ReturnType<typeof memoApp>, id: string) => jt.call("POST", `/api/tasks/${id}/memo`, {});

it("タスクをメモに戻すと、タイトルだけを本文にしたメモができ、タスクは消える", async () => {
  const jt = memoApp("2026-12-22T01:00:00Z");
  const project = (await jt.call("POST", "/api/projects", { name: "自転車" })).body.project;
  const task = (
    await jt.add("チェーンオイルを調べる", { memo: "前回の銘柄を確かめる", soft_target: "2027-01-10", project_id: project.id, tags: ["買い物"] })
  ).body.task;

  const moved = await toMemo(jt, task.id);
  expect(moved.status).toBe(201);
  expect(moved.body).toMatchObject({ created: true, memo: { body: "チェーンオイルを調べる", entryPoint: "WEB", archivedAt: null } });

  // タスクは一覧からも1件の取得からも消え、タグも残らない。
  expect((await jt.call("GET", `/api/tasks/${task.id}`)).status).toBe(404);
  expect((await jt.list("?status=all")).body.tasks).toEqual([]);
  expect((await jt.call("GET", "/api/tags")).body.tags).toEqual([]);
  // メモは Inbox に入り、スマホにも同期で届く。
  expect(ids(await jt.inbox())).toEqual([moved.body.memo.id]);
  expect(changeIds(await jt.sync(0))).toEqual([moved.body.memo.id]);
});

it("メモから作ったタスクをメモに戻すと、元のメモに戻り、もう一度 ToDo にできる", async () => {
  const jt = memoApp("2026-12-22T01:00:00Z");
  await jt.record("w1", "ゴミ袋を買い足す\n45リットル");
  const task = (await jt.toTask("w1")).body.task;

  const moved = await toMemo(jt, task.id);
  expect(moved.status).toBe(200);
  expect(moved.body).toMatchObject({ created: false, memo: { id: "w1", body: "ゴミ袋を買い足す\n45リットル" } });
  expect(ids(await jt.inbox())).toEqual(["w1"]);
  expect((await jt.inbox()).body.taskIds).toEqual({});

  expect((await jt.toTask("w1")).status).toBe(201);
});

it("元のメモが消えていれば、タイトルから新しいメモを作る", async () => {
  const jt = memoApp("2026-12-22T01:00:00Z");
  await jt.record("w1", "ゴミ袋を買い足す");
  const task = (await jt.toTask("w1")).body.task;
  await jt.remove("w1");

  const moved = await toMemo(jt, task.id);
  expect(moved.status).toBe(201);
  expect(moved.body.memo).toMatchObject({ body: "ゴミ袋を買い足す" });
  expect(moved.body.memo.id).not.toBe("w1");
});

it("無いタスクは 404 を返す", async () => {
  const jt = memoApp("2026-12-22T01:00:00Z");
  expect((await toMemo(jt, "01NOTHING0000000000000000")).status).toBe(404);
});

it("カレンダーに載せたタスクをメモに戻すと、予定も消える。Google に届かなければタスクは残る", async () => {
  const events = new Map<string, CalendarEntry>();
  let failing = false;
  const calendar: Calendar = {
    async put(entry) {
      events.set(entry.id, entry);
    },
    async remove(id) {
      if (failing) throw new Error("Google が応答しない");
      events.delete(id);
    },
  };
  const jt = memoApp("2026-12-22T01:00:00Z", { calendar });
  const task = (await jt.add("確定申告を出す", { hard_due: "2027-03-15" })).body.task;
  await jt.settle();
  expect(events.size).toBe(1);

  failing = true;
  expect((await toMemo(jt, task.id)).status).toBe(502);
  expect((await jt.call("GET", `/api/tasks/${task.id}`)).status).toBe(200);
  expect((await jt.inbox()).body.memos).toEqual([]);

  failing = false;
  expect((await toMemo(jt, task.id)).status).toBe(201);
  expect(events.size).toBe(0);
});
