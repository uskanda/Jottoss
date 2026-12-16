import type { TaskStatus } from "./task";

/** 週次レビューの仕分けと、その行き先の状態。 */
export const REVIEW_ACTIONS = { keep: "active", someday: "someday", drop: "dropped" } as const satisfies Record<
  string,
  TaskStatus
>;
export type ReviewAction = keyof typeof REVIEW_ACTIONS;

export function isReviewAction(value: unknown): value is ReviewAction {
  return typeof value === "string" && Object.hasOwn(REVIEW_ACTIONS, value);
}

/** 1回のレビューで提示する最大の件数。設計は3〜5件である。 */
export const REVIEW_SIZE = 5;
/** 古い順に必ず入れる件数。残りは乱数で選ぶ。 */
const OLDEST_KEPT = 3;
/** 提示したタスクをもう一度候補にするまでの日数。 */
export const REPRESENT_AFTER_DAYS = 28;

/**
 * 古い順に並んだ候補から今週提示するタスクを選ぶ。
 * 古いほうから3件を入れ、残りの枠は4件目以降から乱数で選ぶ。random は [0, 1) を返す。
 */
export function pickForReview<T>(oldestFirst: readonly T[], random: () => number): T[] {
  const picked = oldestFirst.slice(0, OLDEST_KEPT);
  const rest = oldestFirst.slice(OLDEST_KEPT);
  while (picked.length < REVIEW_SIZE && rest.length > 0) {
    const index = Math.min(rest.length - 1, Math.floor(random() * rest.length));
    picked.push(...rest.splice(index, 1));
  }
  return picked;
}
