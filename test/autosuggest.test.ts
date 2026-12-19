import { expect, it } from "vitest";
import type { Suggester } from "../src/suggest";
import { jottoss } from "./helpers";

const task = async (jt: ReturnType<typeof jottoss>, id: string) =>
  (await jt.list("?status=all")).body.tasks.find((t: { id: string }) => t.id === id);

it("投入すると、LLM が提案したタグが承認待ちで付く", async () => {
  const seen: Parameters<Suggester>[0][] = [];
  const jt = jottoss("2026-12-15T01:00:00Z", {
    suggester: async (input) => {
      seen.push(input);
      return input.title.includes("税金") ? ["お金", "役所"] : [];
    },
  });
  await jt.add("家計簿の本を読む", { tags: ["お金"] });
  await jt.settle();

  const id = (await jt.add("税金の書類を出す", { memo: "3月15日まで" })).body.task.id;
  await jt.settle();

  const added = await task(jt, id);
  expect(added.tags).toEqual([]);
  expect(added.suggested_tags).toEqual(["お金", "役所"]);
  // 既存のタグを渡して、新しいタグの乱立を防ぐ
  expect(seen.at(-1)).toEqual({ title: "税金の書類を出す", memo: "3月15日まで", existing: ["お金"] });
});

it("提案を待たずに投入の応答を返す", async () => {
  let answer: (tags: string[]) => void = () => {};
  let asked: () => void = () => {};
  const askedOnce = new Promise<void>((resolve) => (asked = resolve));
  const jt = jottoss("2026-12-15T01:00:00Z", {
    suggester: () =>
      new Promise((resolve) => {
        answer = resolve;
        asked();
      }),
  });

  const created = await jt.add("税金の書類を出す");

  expect(created.status).toBe(201);
  expect(created.body.task.suggested_tags).toEqual([]);
  await askedOnce;
  answer(["お金"]);
  await jt.settle();
  expect((await task(jt, created.body.task.id)).suggested_tags).toEqual(["お金"]);
});

it("LLM が失敗しても、投入はできる", async () => {
  const jt = jottoss("2026-12-15T01:00:00Z", {
    suggester: async () => {
      throw new Error("Workers AI が応答しない");
    },
  });

  const created = await jt.add("税金の書類を出す");
  await jt.settle();

  expect(created.status).toBe(201);
  expect((await task(jt, created.body.task.id)).suggested_tags).toEqual([]);
});

it("本人がタグを付けて入れたタスクには提案しない", async () => {
  let calls = 0;
  const jt = jottoss("2026-12-15T01:00:00Z", {
    suggester: async () => {
      calls++;
      return ["お金"];
    },
  });

  const id = (await jt.add("税金の書類を出す", { tags: ["役所"] })).body.task.id;
  await jt.settle();

  expect(calls).toBe(0);
  expect((await task(jt, id)).suggested_tags).toEqual([]);
});

it("提案の生成は、寝かせを先に延ばさない", async () => {
  const jt = jottoss("2026-12-15T01:00:00Z", { suggester: async () => ["お金"] });
  const id = (await jt.add("税金の書類を出す")).body.task.id;
  jt.setNow("2026-12-16T01:00:00Z");
  await jt.settle();

  expect((await task(jt, id)).last_touched_at).toBe("2026-12-15T01:00:00.000Z");
});

it("投入した後で、そのタスクを1件だけ読み直して提案を受け取れる", async () => {
  const jt = jottoss("2026-12-15T01:00:00Z", { suggester: async () => ["お金"] });
  const id = (await jt.add("税金の書類を出す")).body.task.id;
  await jt.settle();

  const one = await jt.call("GET", `/api/tasks/${id}`);

  expect(one.status).toBe(200);
  expect(one.body.task.suggested_tags).toEqual(["お金"]);
  expect((await jt.call("GET", "/api/tasks/01KCG5Z3X0ABCDEFGHJKMNPQRS")).status).toBe(404);
});
