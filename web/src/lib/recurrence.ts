import type { DateField, Recurrence, RecurrenceInput, Task, TaskChange } from "./types";

// 繰り返しの規則と、直すダイアログの欄の値を行き来する。規則の意味と日付の計算はサーバーが持つ。

export const REPEAT_KINDS = [
  { kind: "none", label: "しない" },
  { kind: "daily", label: "毎日" },
  { kind: "weekdays", label: "平日（月〜金）" },
  { kind: "weekly", label: "毎週（曜日を選ぶ）" },
  { kind: "monthly", label: "毎月（日を選ぶ）" },
  { kind: "yearly", label: "毎年（月日を選ぶ）" },
  { kind: "interval", label: "一定の間隔（基準日から）" },
  { kind: "completion", label: "一定の間隔（完了した日から）" },
] as const;
export type RepeatKind = (typeof REPEAT_KINDS)[number]["kind"];

export const WEEKDAYS = ["月", "火", "水", "木", "金", "土", "日"];
const WORKDAYS = "1,2,3,4,5";

export type RepeatForm = {
  kind: RepeatKind;
  interval: string;
  unit: Recurrence["unit"];
  weekdays: number[];
  month: number;
  day: number;
  anchor: string;
  until: string;
  leadDays: number;
  field: DateField;
  /** 間隔の規則が持つ月日。基準日と単位を変えなければそのまま送る。31日の指定を、短い月の基準日で失わないため。 */
  kept: Pick<Recurrence, "unit" | "anchor" | "month" | "day"> | null;
};

/** 今日の日付（日本時間）。 */
export const today = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Tokyo" });

function kindOf(rule: Recurrence): RepeatKind {
  if (rule.basis === "completion") return "completion";
  if (rule.interval > 1) return "interval";
  if (rule.unit === "week") return rule.weekdays?.join() === WORKDAYS ? "weekdays" : "weekly";
  return ({ day: "daily", month: "monthly", year: "yearly" } as const)[rule.unit];
}

export function toRepeatForm(task: Pick<Task, "recurrence" | "hard_due" | "soft_target">, now = today()): RepeatForm {
  const rule = task.recurrence;
  const start = task.hard_due ?? task.soft_target ?? now;
  const weekday = ((new Date(`${start}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;
  return {
    kind: rule ? kindOf(rule) : "none",
    interval: String(rule?.interval ?? 2),
    unit: rule?.unit ?? "week",
    weekdays: rule ? (rule.weekdays ?? []) : [weekday],
    month: rule?.month ?? Number(start.slice(5, 7)),
    day: rule?.day ?? Number(start.slice(8, 10)),
    anchor: rule?.basis === "schedule" ? rule.anchor : "",
    until: rule?.until ?? "",
    leadDays: rule?.lead_days ?? 0,
    field: rule?.date_field ?? (task.hard_due ? "hard_due" : "soft_target"),
    kept: rule?.basis === "schedule" && rule.interval > 1 ? { unit: rule.unit, anchor: rule.anchor, month: rule.month, day: rule.day } : null,
  };
}

/** 欄の値を、API に送る規則にする。足りない欄があれば、その理由の文を返す。 */
export function fromRepeatForm(form: RepeatForm): RecurrenceInput | null | string {
  const common = { until: form.until || null, lead_days: form.leadDays, date_field: form.field };
  switch (form.kind) {
    case "none":
      return null;
    case "daily":
      return { unit: "day", ...common };
    case "weekdays":
      return { unit: "week", weekdays: [1, 2, 3, 4, 5], ...common };
    case "weekly":
      return form.weekdays.length > 0 ? { unit: "week", weekdays: sorted(form.weekdays), ...common } : "繰り返す曜日を選んでください。";
    case "monthly":
      return { unit: "month", day: form.day, ...common };
    case "yearly":
      return { unit: "year", month: form.month, day: form.day, ...common };
  }
  const interval = Number(form.interval);
  if (!Number.isInteger(interval) || interval < 1) return "間隔は1以上の数で入れてください。";
  if (form.kind === "completion") return { unit: form.unit, interval, basis: "completion", ...common };
  const rule: RecurrenceInput = { unit: form.unit, interval, anchor: form.anchor || null, ...common };
  if (form.unit === "week" && form.weekdays.length > 0) return { ...rule, weekdays: sorted(form.weekdays) };
  if (form.kept && form.kept.unit === form.unit && form.kept.anchor === form.anchor && form.kept.day !== null) {
    return { ...rule, day: form.kept.day, ...(form.kept.month !== null ? { month: form.kept.month } : {}) };
  }
  return rule;
}

/**
 * 直すダイアログの日付と繰り返しから、送る項目だけを作る。足りない欄があれば、その理由の文を返す。
 * 日付を送ると、サーバーはその日をそのまま使う。規則に合う日を選ばせたいときは、日付を送らない。
 */
export function scheduleChange(
  task: Pick<Task, "recurrence" | "hard_due" | "soft_target">,
  dates: Pick<Task, "hard_due" | "soft_target">,
  form: RepeatForm,
): Pick<TaskChange, "hard_due" | "soft_target" | "recurrence"> | string {
  const recurrence = fromRepeatForm(form);
  if (typeof recurrence === "string") return recurrence;
  const before = toRepeatForm(task);
  const change: Pick<TaskChange, "hard_due" | "soft_target" | "recurrence"> = {};
  // 日付の種類を変えて欄が入れ替わっただけなら、本人が選んだ日付ではない。移すのはサーバーに任せる。
  const swapped = recurrence && form.field !== before.field && dates.hard_due === task.soft_target && dates.soft_target === task.hard_due;
  if (!swapped) {
    if (dates.hard_due !== task.hard_due) change.hard_due = dates.hard_due;
    if (dates.soft_target !== task.soft_target) change.soft_target = dates.soft_target;
  }
  // 規則が同じでも、日付を空けたときは送る。日付だけを消すと、繰り返しも外れるためである。
  const emptied = recurrence && !dates.hard_due && !dates.soft_target;
  if (emptied || JSON.stringify(recurrence) !== JSON.stringify(fromRepeatForm(before))) change.recurrence = recurrence;
  return change;
}

const sorted = (days: number[]) => [...days].sort((a, b) => a - b);

/** まだ今やるに出ていない繰り返しの回なら、出る日を返す。 */
export function waitingUntil(task: Pick<Task, "status" | "show_from">, now = today()): string | null {
  return task.status === "active" && task.show_from && task.show_from > now ? task.show_from : null;
}
