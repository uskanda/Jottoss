import { expect, it } from "vitest";
import { workersAiSuggester } from "../src/suggest";

const input = { title: "税金の書類を出す", memo: null, existing: ["お金"] };
const fakeAi = (response: unknown) => {
  const calls: { model: string; options: Record<string, any> }[] = [];
  const ai = {
    run: async (model: string, options: Record<string, any>) => {
      calls.push({ model, options });
      return { response };
    },
  };
  return { ai: ai as unknown as Ai, calls };
};

it("Workers AI の応答からタグの名前を取り出す", async () => {
  const { ai, calls } = fakeAi('{"tags": ["お金", " 役所 ", "お金", ""]}');

  const tags = await workersAiSuggester(ai, "@cf/test/model")(input);

  expect(tags).toEqual(["お金", "役所"]);
  expect(calls[0]!.model).toBe("@cf/test/model");
  // 既存のタグとタスクの内容をプロンプトに入れる
  const prompt = JSON.stringify(calls[0]!.options.messages);
  expect(prompt).toContain("税金の書類を出す");
  expect(prompt).toContain("お金");
});

it("JSON モードで読み取り済みのオブジェクトが返っても読める", async () => {
  const { ai } = fakeAi({ tags: ["役所"] });
  expect(await workersAiSuggester(ai, "m")(input)).toEqual(["役所"]);
});

it("提案は3件まで、#と長すぎる名前は落とす", async () => {
  const { ai } = fakeAi({ tags: ["#お金", "役所", "x".repeat(51), "書類", "年1回"] });
  expect(await workersAiSuggester(ai, "m")(input)).toEqual(["お金", "役所", "書類"]);
});

it("読めない応答は、提案なしとして扱う", async () => {
  expect(await workersAiSuggester(fakeAi("タグはお金です").ai, "m")(input)).toEqual([]);
  expect(await workersAiSuggester(fakeAi(null).ai, "m")(input)).toEqual([]);
});
