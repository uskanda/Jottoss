import { expect, it } from "vitest";
import { jottoss, titles } from "./helpers";

it("状態遷移表に無い遷移は拒否する", async () => {
  const jt = jottoss("2026-12-15T01:00:00Z");
  const finished = (await jt.add("やったこと")).body.task.id;
  const open = (await jt.add("まだのこと")).body.task.id;

  const done = await jt.patch(finished, { status: "done" });
  expect(done.status).toBe(200);
  expect(done.body.task.status).toBe("done");

  expect((await jt.patch(finished, { status: "someday" })).status).toBe(409); // done からは active にだけ戻せる
  expect((await jt.patch(open, { status: "dormant" })).status).toBe(409); // 寝かせへ移すのは Cron だけ
  expect(titles(await jt.list("?status=done"))).toEqual(["やったこと"]);
  expect(titles(await jt.list())).toEqual(["まだのこと"]);
});
