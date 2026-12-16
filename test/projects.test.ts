import { expect, it } from "vitest";
import { jottoss, runCron, titles as inOrder } from "./helpers";

// 同じ時刻に入れたタスクの並びは決まらないので、タイトルの順にそろえて比べる。
const titles = (reply: Parameters<typeof inOrder>[0]) => inOrder(reply).sort();

const names = (reply: { body: Record<string, any> }) => (reply.body.projects as { name: string }[]).map((p) => p.name);

it("タスクをプロジェクトに入れると、そのプロジェクトで絞り込める", async () => {
  const jt = jottoss("2026-12-15T01:00:00Z");
  const created = await jt.call("POST", "/api/projects", { name: "確定申告" });
  expect(created.status).toBe(201);
  expect(created.body.project).toMatchObject({ name: "確定申告", memo: null, status: "active" });
  const project = created.body.project.id as string;

  const inProject = await jt.add("医療費の領収書を集める", { project_id: project });
  expect(inProject.body.task.project_id).toBe(project);
  const later = (await jt.add("源泉徴収票を探す")).body.task; // 投入のときは未分類でよい
  expect(later.project_id).toBeNull();
  await jt.patch(later.id, { project_id: project });
  await jt.add("牛乳を買う");

  expect(titles(await jt.list(`?project=${project}`))).toEqual(["医療費の領収書を集める", "源泉徴収票を探す"]);
  expect(titles(await jt.list("?project=none"))).toEqual(["牛乳を買う"]);
  expect(titles(await jt.list())).toHaveLength(3);

  await jt.patch(later.id, { project_id: null }); // 未分類に戻せる
  expect(titles(await jt.list("?project=none"))).toEqual(["源泉徴収票を探す", "牛乳を買う"]);
});

it("存在しないプロジェクトにはタスクを入れられない", async () => {
  const jt = jottoss("2026-12-15T01:00:00Z");

  expect((await jt.add("行き先の無いタスク", { project_id: "01NOSUCHPROJECT" })).status).toBe(400);
  const task = (await jt.add("未分類のタスク")).body.task.id;
  expect((await jt.patch(task, { project_id: "01NOSUCHPROJECT" })).status).toBe(400);
  expect((await jt.list(`?project=01NOSUCHPROJECT`)).status).toBe(400);
  expect(titles(await jt.list())).toEqual(["未分類のタスク"]);
});

it("アーカイブしたプロジェクトは既定の一覧から消え、タスクは残る", async () => {
  const jt = jottoss("2026-12-15T01:00:00Z");
  const old = (await jt.call("POST", "/api/projects", { name: "引っ越し" })).body.project.id as string;
  await jt.call("POST", "/api/projects", { name: "確定申告", memo: "3月15日まで" });
  await jt.add("住所変更の届けを出す", { project_id: old });

  const renamed = await jt.call("PATCH", `/api/projects/${old}`, { name: "引っ越し（済）", status: "archived" });
  expect(renamed.status).toBe(200);
  expect(renamed.body.project).toMatchObject({ name: "引っ越し（済）", status: "archived" });

  expect(names(await jt.call("GET", "/api/projects"))).toEqual(["確定申告"]);
  expect(names(await jt.call("GET", "/api/projects?status=all"))).toEqual(["引っ越し（済）", "確定申告"]);
  expect(titles(await jt.list(`?project=${old}`))).toEqual(["住所変更の届けを出す"]);

  await jt.call("PATCH", `/api/projects/${old}`, { status: "active" }); // 戻せる
  expect(names(await jt.call("GET", "/api/projects"))).toEqual(["引っ越し（済）", "確定申告"]);
  expect((await jt.call("POST", "/api/projects", { name: "  " })).status).toBe(400);
  expect((await jt.call("PATCH", "/api/projects/01NOSUCHPROJECT", { name: "x" })).status).toBe(404);
});

it("プロジェクトの一覧は、今やるタスクの件数を返す", async () => {
  const jt = jottoss("2026-12-01T01:00:00Z");
  const project = (await jt.call("POST", "/api/projects", { name: "確定申告" })).body.project.id as string;
  await jt.add("寝かせになるタスク", { project_id: project });
  jt.setNow("2026-12-07T01:00:00Z");
  await jt.add("今やるタスク1", { project_id: project });
  await jt.add("今やるタスク2", { project_id: project });
  await runCron("2026-12-07T18:00:00Z");

  const list = await jt.call("GET", "/api/projects");

  expect(list.body.projects).toMatchObject([{ name: "確定申告", active_count: 2 }]);
});
