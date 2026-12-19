import { expect, it } from "vitest";
import { jottoss, titles as inOrder } from "./helpers";

// 同じ時刻に入れたタスクの並びは決まらないので、タイトルの順にそろえて比べる。
const titles = (reply: Parameters<typeof inOrder>[0]) => inOrder(reply).sort();

const tagCounts = async (jt: ReturnType<typeof jottoss>) =>
  Object.fromEntries(((await jt.call("GET", "/api/tags")).body.tags as { name: string; count: number }[]).map((t) => [t.name, t.count]));

it("タスクにタグを付けると、タグで絞り込める", async () => {
  const jt = jottoss("2026-12-15T01:00:00Z");
  const tax = await jt.add("税金の書類を出す", { tags: ["お金", " 役所 ", "お金"] });
  expect(tax.status).toBe(201);
  expect(tax.body.task.tags).toEqual(["お金", "役所"]); // 前後の空白と重複は落とす
  const milk = (await jt.add("牛乳を買う")).body.task;
  expect(milk.tags).toEqual([]);
  await jt.patch(milk.id, { tags: ["買い物"] });
  const book = (await jt.add("家計簿の本を読む", { tags: ["お金"] })).body.task;

  expect(titles(await jt.list(`?tag=${encodeURIComponent("お金")}`))).toEqual(["家計簿の本を読む", "税金の書類を出す"]);
  expect((await jt.list()).body.tasks.find((t: { id: string }) => t.id === milk.id).tags).toEqual(["買い物"]);
  expect(titles(await jt.list(`?tag=${encodeURIComponent("無いタグ")}`))).toEqual([]);

  // tags は付け直しで、渡した集合に置き換わる。タイトルだけの変更ではタグは変わらない
  await jt.patch(book.id, { title: "家計簿の本を買う" });
  expect((await jt.patch(tax.body.task.id, { tags: ["役所"] })).body.task.tags).toEqual(["役所"]);
  expect(titles(await jt.list(`?tag=${encodeURIComponent("お金")}`))).toEqual(["家計簿の本を買う"]);
  expect((await jt.patch(milk.id, { tags: "買い物" })).status).toBe(400);
});

it("タグの一覧は使っているタグだけを件数つきで返す", async () => {
  const jt = jottoss("2026-12-15T01:00:00Z");
  const a = (await jt.add("税金の書類を出す", { tags: ["お金", "役所"] })).body.task.id;
  await jt.add("家計簿の本を読む", { tags: ["お金"] });
  const project = (await jt.call("POST", "/api/projects", { name: "確定申告", tags: ["お金"] })).body.project;
  expect(project.tags).toEqual(["お金"]);

  expect(await tagCounts(jt)).toEqual({ お金: 3, 役所: 1 });

  await jt.patch(a, { tags: [] }); // どこからも使われなくなったタグは一覧から消える
  expect(await tagCounts(jt)).toEqual({ お金: 2 });
});

it("プロジェクトのタグを付け直せる", async () => {
  const jt = jottoss("2026-12-15T01:00:00Z");
  const id = (await jt.call("POST", "/api/projects", { name: "確定申告" })).body.project.id as string;

  const tagged = await jt.call("PATCH", `/api/projects/${id}`, { tags: ["お金", "年1回"] });
  expect(tagged.body.project.tags).toEqual(["お金", "年1回"]);
  await jt.call("PATCH", `/api/projects/${id}`, { tags: ["年1回"] });

  expect((await jt.call("GET", "/api/projects")).body.projects[0].tags).toEqual(["年1回"]);
});

it("タグやプロジェクトを付けるのは操作として数え、寝かせを先に延ばす", async () => {
  const jt = jottoss("2026-12-01T01:00:00Z");
  const id = (await jt.add("税金の書類を出す")).body.task.id;
  jt.setNow("2026-12-05T01:00:00Z");

  const touched = await jt.patch(id, { tags: ["お金"] });

  expect(touched.body.task.last_touched_at).toBe("2026-12-05T01:00:00.000Z");
});
