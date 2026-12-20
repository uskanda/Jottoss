import { tagText } from "./tags";
import type { Project, ReviewAction, Task } from "./types";

/** タスクの行の2行目。プロジェクト・タグ・期限・目安を「・」でつなぐ。 */
export function taskMeta(task: Task, projects: Project[]): string {
  const parts: string[] = [];
  const project = projects.find((p) => p.id === task.project_id);
  if (project) parts.push(project.name);
  if (task.tags.length) parts.push(tagText(task.tags));
  if (task.hard_due) parts.push(`期限 ${task.hard_due}`);
  if (task.soft_target) parts.push(`目安 ${task.soft_target}`);
  return parts.join("・");
}

/** 週次レビューの選択肢。仕分けた後に出す文も持つ。 */
export const REVIEW_CHOICES: { action: ReviewAction; label: string; result: string }[] = [
  { action: "keep", label: "続ける", result: "続けることにしました" },
  { action: "someday", label: "いつか", result: "いつかに回しました" },
  { action: "drop", label: "捨てる", result: "捨てました" },
];
