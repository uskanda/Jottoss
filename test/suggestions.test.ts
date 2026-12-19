import { expect, it } from "vitest";
import { jottoss, titles } from "./helpers";

const suggest = (jt: ReturnType<typeof jottoss>, id: string, tags: unknown) =>
  jt.call("POST", `/api/tasks/${id}/suggestions`, { tags });
const accept = (jt: ReturnType<typeof jottoss>, id: string, tag: string) =>
  jt.call("POST", `/api/tasks/${id}/suggestions/accept`, { tag });
const dismiss = (jt: ReturnType<typeof jottoss>, id: string, tag: string) =>
  jt.call("POST", `/api/tasks/${id}/suggestions/dismiss`, { tag });
const byTag = (jt: ReturnType<typeof jottoss>, tag: string) => jt.list(`?tag=${encodeURIComponent(tag)}`);
const tagNames = async (jt: ReturnType<typeof jottoss>) =>
  ((await jt.call("GET", "/api/tags")).body.tags as { name: string }[]).map((t) => t.name);

it("提案されたタグは、承認するまでタグとして数えない", async () => {
  const jt = jottoss("2026-12-15T01:00:00Z");
  const id = (await jt.add("税金の書類を出す", { tags: ["役所"] })).body.task.id;

  const suggested = await suggest(jt, id, ["お金", " 年1回 ", "お金"]);

  expect(suggested.status).toBe(200);
  expect(suggested.body.task.tags).toEqual(["役所"]);
  expect(suggested.body.task.suggested_tags).toEqual(["お金", "年1回"]); // 前後の空白と重複は落とす
  expect(titles(await byTag(jt, "お金"))).toEqual([]);
  expect(await tagNames(jt)).toEqual(["役所"]);
  expect((await jt.add("牛乳を買う")).body.task.suggested_tags).toEqual([]);
});

it("提案を承認すると、確定したタグになる", async () => {
  const jt = jottoss("2026-12-15T01:00:00Z");
  const id = (await jt.add("税金の書類を出す")).body.task.id;
  await suggest(jt, id, ["お金", "役所"]);

  const accepted = await accept(jt, id, "お金");

  expect(accepted.status).toBe(200);
  expect(accepted.body.task.tags).toEqual(["お金"]);
  expect(accepted.body.task.suggested_tags).toEqual(["役所"]);
  expect(titles(await byTag(jt, "お金"))).toEqual(["税金の書類を出す"]);
  expect((await accept(jt, id, "無い提案")).status).toBe(404);
  expect((await accept(jt, "01KCG5Z3X0ABCDEFGHJKMNPQRS", "お金")).status).toBe(404);
});

it("提案を断ると、提案だけが消える", async () => {
  const jt = jottoss("2026-12-15T01:00:00Z");
  const id = (await jt.add("税金の書類を出す", { tags: ["役所"] })).body.task.id;
  await suggest(jt, id, ["お金"]);

  const dismissed = await dismiss(jt, id, "お金");

  expect(dismissed.status).toBe(200);
  expect(dismissed.body.task.tags).toEqual(["役所"]);
  expect(dismissed.body.task.suggested_tags).toEqual([]);
  expect((await dismiss(jt, id, "お金")).status).toBe(404);
  // 断った提案のためだけにあったタグは残さない
  await jt.patch(id, { tags: [] });
  expect(await tagNames(jt)).toEqual([]);
});

it("提案を送り直すと、承認待ちの提案が置き換わる", async () => {
  const jt = jottoss("2026-12-15T01:00:00Z");
  const id = (await jt.add("税金の書類を出す", { tags: ["役所"] })).body.task.id;
  await suggest(jt, id, ["お金", "年1回"]);

  // すでに付いているタグは提案にしない
  const again = await suggest(jt, id, ["書類", "役所"]);

  expect(again.body.task.tags).toEqual(["役所"]);
  expect(again.body.task.suggested_tags).toEqual(["書類"]);
  expect((await suggest(jt, id, "お金")).status).toBe(400);
  expect((await suggest(jt, "01KCG5Z3X0ABCDEFGHJKMNPQRS", ["お金"])).status).toBe(404);
});

it("本人がタグを付け直しても、承認待ちの提案は残る", async () => {
  const jt = jottoss("2026-12-15T01:00:00Z");
  const id = (await jt.add("税金の書類を出す")).body.task.id;
  await suggest(jt, id, ["お金", "年1回"]);

  // 提案と同じ名前を本人が付けると、その提案は確定に変わる
  const retagged = await jt.patch(id, { tags: ["役所", "お金"] });

  expect(retagged.body.task.tags).toEqual(["お金", "役所"]);
  expect(retagged.body.task.suggested_tags).toEqual(["年1回"]);
});

it("提案が届くことと断ることは操作に数えず、承認は操作に数える", async () => {
  const jt = jottoss("2026-12-01T01:00:00Z");
  const id = (await jt.add("税金の書類を出す")).body.task.id;

  jt.setNow("2026-12-03T01:00:00Z");
  const suggested = await suggest(jt, id, ["お金", "役所"]);
  jt.setNow("2026-12-04T01:00:00Z");
  const dismissed = await dismiss(jt, id, "役所");
  jt.setNow("2026-12-05T01:00:00Z");
  const accepted = await accept(jt, id, "お金");

  expect(suggested.body.task.last_touched_at).toBe("2026-12-01T01:00:00.000Z");
  expect(dismissed.body.task.last_touched_at).toBe("2026-12-01T01:00:00.000Z");
  expect(accepted.body.task.last_touched_at).toBe("2026-12-05T01:00:00.000Z");
});

it("承認待ちの提案があるタスクだけを一覧できる", async () => {
  const jt = jottoss("2026-12-15T01:00:00Z");
  const tax = (await jt.add("税金の書類を出す")).body.task.id;
  await jt.add("牛乳を買う", { tags: ["買い物"] });
  const done = (await jt.add("家計簿の本を読む")).body.task.id;
  await suggest(jt, tax, ["お金"]);
  await suggest(jt, done, ["お金"]);
  await jt.patch(done, { status: "done" }); // 状態に関係なく探す

  const waiting = await jt.list("?suggested=1");

  expect(titles(waiting).sort()).toEqual(["家計簿の本を読む", "税金の書類を出す"]);
});
