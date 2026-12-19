import { listTags } from "./tags";
import { suggestTags } from "./tasks";
import type { Task } from "./domain/task";

/** タスクの内容と既存のタグから、タグの候補を返す。 */
export type Suggester = (input: { title: string; memo: string | null; existing: string[] }) => Promise<string[]>;

/** 既定のモデル。JSON モードに対応していて、日本語のタイトルを扱える大きさのもの。wrangler.toml の AI_MODEL で変えられる。 */
export const DEFAULT_MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";

const MAX_TAGS = 3;
const TAG_MAX_LENGTH = 50;

const SCHEMA = {
  type: "object",
  properties: { tags: { type: "array", items: { type: "string" }, maxItems: MAX_TAGS } },
  required: ["tags"],
};

const SYSTEM = [
  "あなたは個人用ToDoアプリのタグ付け係です。",
  `タスクに合うタグを0〜${MAX_TAGS}個選び、{"tags": [...]} の JSON だけを返します。`,
  "既存のタグに合うものがあれば、必ずそれを使います。新しいタグは、既存のどれにも当てはまらないときだけ作ります。",
  "タグは短い日本語の名詞にし、# は付けません。合うものが無ければ空の配列を返します。",
].join("\n");

export function workersAiSuggester(ai: Ai, model: string): Suggester {
  return async ({ title, memo, existing }) => {
    const user = [
      `既存のタグ: ${existing.length > 0 ? existing.join("、") : "（まだ無い）"}`,
      `タスク: ${title}`,
      memo ? `メモ: ${memo}` : null,
    ]
      .filter(Boolean)
      .join("\n");
    const result = (await ai.run(model as Parameters<Ai["run"]>[0], {
      messages: [
        { role: "system", content: SYSTEM },
        { role: "user", content: user },
      ],
      response_format: { type: "json_schema", json_schema: SCHEMA },
    } as never)) as { response?: unknown };
    return readTags(result?.response);
  };
}

/** モデルの応答からタグを取り出す。JSON モードでも形が守られるとは限らないので、読めなければ空にする。 */
function readTags(response: unknown): string[] {
  let value = response;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return [];
    }
  }
  const tags = (value as { tags?: unknown } | null)?.tags;
  if (!Array.isArray(tags)) return [];
  const names = tags
    .filter((t): t is string => typeof t === "string")
    .map((t) => t.trim().replace(/^#+/, "").trim())
    .filter((t) => t.length > 0 && t.length <= TAG_MAX_LENGTH);
  return [...new Set(names)].slice(0, MAX_TAGS);
}

/**
 * 投入したタスクにタグを提案する。投入の応答を返した後に動かす。
 * 失敗しても投入には響かせない。提案は本人の操作ではないので、寝かせの判定は動かさない。
 */
export async function suggestForNewTask(db: D1Database, suggester: Suggester, task: Task, now: Date): Promise<void> {
  try {
    const existing = (await listTags(db)).map((t) => t.name);
    const tags = (await suggester({ title: task.title, memo: task.memo, existing })).filter((t) => !task.tags.includes(t));
    // wrangler tail で、提案が作られたかどうかを追えるようにする。
    console.log(`タグの提案: ${task.id} → ${tags.length > 0 ? tags.join(", ") : "なし"}`);
    if (tags.length > 0) await suggestTags(db, task, tags, now);
  } catch (error) {
    console.error("タグの提案に失敗した", error);
  }
}
