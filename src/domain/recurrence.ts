import { addDays } from "./time";

// 繰り返しの規則と、次の回の日付の計算。決まりは plans/recurring-tasks/decisions.md にある。
// 日付はすべて東京の日付 YYYY-MM-DD で扱う。

const UNITS = ["day", "week", "month", "year"] as const;
type Unit = (typeof UNITS)[number];

/** 数え方。schedule は基準日から、completion は完了した日から数える。 */
const BASES = ["schedule", "completion"] as const;

/** 各回の日付を入れる欄。 */
const DATE_FIELDS = ["hard_due", "soft_target"] as const;
export type DateField = (typeof DATE_FIELDS)[number];

/** 保存する規則。省いた項目は normalize が埋めるので、これだけで次の回を計算できる。 */
export type Recurrence = {
  unit: Unit;
  interval: number;
  basis: (typeof BASES)[number];
  /** week のとき。月曜が1、日曜が7。小さい順。 */
  weekdays: number[] | null;
  /** year のとき。 */
  month: number | null;
  /** month と year のとき。その日が無い月では月末にする。 */
  day: number | null;
  /** 間隔を数え始める基準日。 */
  anchor: string;
  /** 終了日。この日までの回を作る。 */
  until: string | null;
  /** 日付の何日前から今やるに出すか。 */
  lead_days: number;
  date_field: DateField;
};

/** 要求で受け取る規則。unit のほかは省ける。 */
export type RecurrenceInput = Pick<Recurrence, "unit" | "interval" | "basis" | "weekdays" | "month" | "day" | "until" | "lead_days"> & {
  anchor: string | null;
  date_field: DateField | null;
};

/** 繰り返しに関わるタスクの列。 */
export type Schedule = {
  hard_due: string | null;
  soft_target: string | null;
  recurrence: Recurrence | null;
  /** この回の、規則の上での日付。本人が日付をずらしても変えない。 */
  occurs_on: string | null;
  /** 今やるに出し始める日。null はいつも出す。 */
  show_from: string | null;
};

const MAX_INTERVAL = 999;
const MAX_LEAD_DAYS = 365;
const LAST_DATE = "9999-12-31";
const WEEKDAY_NAMES = ["月", "火", "水", "木", "金", "土", "日"];
const INPUT_KEYS = ["unit", "interval", "basis", "weekdays", "month", "day", "anchor", "until", "lead_days", "date_field"];

const daysIn = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();
const weekdayOf = (date: string) => ((new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;
const parts = (date: string) => date.split("-").map(Number) as [number, number, number];
const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
const isInt = (value: unknown, min: number, max: number): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;

/** 0年1月から数えた月と日を日付にする。その日が無い月では月末にする。 */
function dateInMonth(monthIndex: number, day: number): string {
  const year = Math.floor(monthIndex / 12);
  const month = (monthIndex % 12) + 1;
  const dd = Math.min(day, daysIn(year, month));
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(dd).padStart(2, "0")}`;
}

/**
 * 要求の値を規則として読む。読めなければ理由の文を返す。
 * parseDate は、日付として正しい文字列だけを返す。
 */
export function parseRecurrence(value: unknown, parseDate: (value: unknown) => string | null | undefined): RecurrenceInput | string {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return "recurrence は規則のオブジェクトか null で指定する";
  const unknown = Object.keys(value).find((key) => !INPUT_KEYS.includes(key));
  if (unknown) return `recurrence に ${unknown} という項目は無い`;
  // null は、省いたのと同じに扱う。応答の規則をそのまま送り返せる。
  const given = Object.fromEntries(Object.entries(value).filter(([, v]) => v !== null)) as Record<string, unknown>;
  const { unit, interval = 1, basis = "schedule", weekdays, month, day, lead_days = 0, date_field } = given;
  if (!UNITS.includes(unit as Unit)) return "recurrence.unit は day / week / month / year のどれかにする";
  if (!isInt(interval, 1, MAX_INTERVAL)) return `recurrence.interval は1から${MAX_INTERVAL}の整数にする`;
  if (!BASES.includes(basis as Recurrence["basis"])) return "recurrence.basis は schedule か completion にする";
  if (weekdays !== undefined) {
    if (unit !== "week") return "recurrence.weekdays は unit が week のときだけ指定できる";
    if (!Array.isArray(weekdays) || weekdays.length === 0 || !weekdays.every((d) => isInt(d, 1, 7))) {
      return "recurrence.weekdays は1（月曜）から7（日曜）の配列にする";
    }
  }
  if (day !== undefined) {
    if (unit !== "month" && unit !== "year") return "recurrence.day は unit が month か year のときだけ指定できる";
    if (!isInt(day, 1, 31)) return "recurrence.day は1から31の整数にする";
  }
  if (unit === "year") {
    if ((month === undefined) !== (day === undefined)) return "毎年の日付は recurrence.month と recurrence.day の両方で指定する";
    if (month !== undefined && !isInt(month, 1, 12)) return "recurrence.month は1から12の整数にする";
    if (month !== undefined && (day as number) > daysIn(2028, month as number)) return `${month}月${day}日という日は無い`;
  } else if (month !== undefined) return "recurrence.month は unit が year のときだけ指定できる";
  if (basis === "completion" && (weekdays !== undefined || day !== undefined)) {
    return "完了した日から数えるときは、曜日や日を指定できない";
  }
  if (!isInt(lead_days, 0, MAX_LEAD_DAYS)) return `recurrence.lead_days は0から${MAX_LEAD_DAYS}の整数にする`;
  if (date_field !== undefined && !DATE_FIELDS.includes(date_field as DateField)) {
    return "recurrence.date_field は hard_due か soft_target にする";
  }
  const anchor = parseDate(given.anchor ?? null);
  if (anchor === undefined) return "recurrence.anchor は YYYY-MM-DD で指定する";
  const until = parseDate(given.until ?? null);
  if (until === undefined) return "recurrence.until は YYYY-MM-DD か null で指定する";
  return {
    unit: unit as Unit,
    interval,
    basis: basis as Recurrence["basis"],
    weekdays: weekdays === undefined ? null : [...new Set(weekdays as number[])].sort((a, b) => a - b),
    month: (month as number | undefined) ?? null,
    day: (day as number | undefined) ?? null,
    anchor,
    until,
    lead_days,
    date_field: (date_field as DateField | undefined) ?? null,
  };
}

/** 省いた曜日や日を基準日から埋める。完了した日から数える規則には要らないので空のままにする。 */
function normalize(input: RecurrenceInput, anchor: string, date_field: DateField): Recurrence {
  const [, month, day] = parts(anchor);
  const fixed = input.basis === "schedule";
  return {
    ...input,
    anchor,
    date_field,
    weekdays: fixed && input.unit === "week" ? (input.weekdays ?? [weekdayOf(anchor)]) : null,
    month: fixed && input.unit === "year" ? (input.month ?? month) : null,
    day: fixed && (input.unit === "month" || input.unit === "year") ? (input.day ?? day) : null,
  };
}

/** 基準日から数える規則の、from 以降で最初の日付。 */
function firstFrom(rule: Recurrence, from: string): string {
  const mod = (n: number, by: number) => ((n % by) + by) % by;
  if (rule.unit === "day") return addDays(from, mod(daysBetween(from, rule.anchor), rule.interval));
  if (rule.unit === "week") {
    const monday = (date: string) => addDays(date, 1 - weekdayOf(date));
    const week = monday(from);
    const wait = mod(daysBetween(week, monday(rule.anchor)), rule.interval * 7);
    const inWeek = (start: string) => rule.weekdays!.map((d) => addDays(start, d - 1)).find((date) => date >= from);
    // その週に残りの曜日が無ければ、次の番の週の最初の曜日になる。
    return inWeek(addDays(week, wait)) ?? inWeek(addDays(week, wait + rule.interval * 7))!;
  }
  const step = rule.unit === "year" ? rule.interval * 12 : rule.interval;
  const [anchorYear, anchorMonth] = parts(rule.anchor);
  const phase = anchorYear * 12 + (rule.month ?? anchorMonth) - 1;
  const [year, month] = parts(from);
  const start = year * 12 + month - 1;
  const index = start + mod(phase - start, step);
  const date = dateInMonth(index, rule.day!);
  return date >= from ? date : dateInMonth(index + step, rule.day!);
}

/** date に間隔を1回分足す。 */
function addInterval(rule: Recurrence, date: string): string {
  if (rule.unit === "day") return addDays(date, rule.interval);
  if (rule.unit === "week") return addDays(date, rule.interval * 7);
  const [year, month, day] = parts(date);
  return dateInMonth(year * 12 + month - 1 + rule.interval * (rule.unit === "year" ? 12 : 1), day);
}

/** 規則が before から変わらないか。終了日や出す日だけの変更は、変わらないものとする。 */
function samePattern(before: Recurrence | null, input: RecurrenceInput, date: string | null): before is Recurrence {
  if (!before || (input.anchor && input.anchor !== before.anchor)) return false;
  const pattern = (r: Recurrence) => JSON.stringify([r.unit, r.interval, r.basis, r.weekdays, r.month, r.day]);
  return pattern(before) === pattern(normalize(input, input.anchor ?? date ?? before.anchor, before.date_field));
}

/**
 * from 以降で、規則に合う最初の日付。省いた曜日や日は base から埋める。
 * 基準日が無ければ、最初に合う日がそのまま基準日になるので、間隔は数えない。
 */
function firstDate(input: RecurrenceInput, base: string, field: DateField, from: string): string {
  if (input.basis === "completion") return from;
  return firstFrom(input.anchor ? normalize(input, input.anchor, field) : normalize({ ...input, interval: 1 }, base, field), from);
}

const later = (a: string, b: string) => (a > b ? a : b);

/** 今やるに出し始める日。2つの日付の早いほうから、lead_days だけ前にする。 */
function showFrom(rule: Recurrence, hard_due: string | null, soft_target: string | null): string | null {
  const [first] = [hard_due, soft_target].filter((d) => d !== null).sort();
  return first === undefined ? null : addDays(first, -rule.lead_days);
}

/**
 * タスクの作成と編集の後の、繰り返しに関わる列を決める。不正な組み合わせなら理由の文を返す。
 * recurrence を省くと今の規則を残し、null なら外す。
 * 日付の無いタスクに規則を付けると、今日以降の最初の回の日付を入れる。日付を両方外すと、規則も外れる。
 * 日付を渡さずに規則だけを変えると、合わなくなった日付を規則に合う日へ動かす。
 * show_from は、繰り返さないタスクの今やるに出す日。省くと今の値を残し、null なら外す。ハード期限より後にはできない。
 * earliest は、日付を選ぶときの最初の日。ふだんは今日で、前の回があれば、その回より後の日になる。
 */
export function planSchedule(
  current: Schedule,
  change: { hard_due?: string | null; soft_target?: string | null; recurrence?: RecurrenceInput | null; show_from?: string | null },
  earliest: string,
): Schedule | string {
  const dates = {
    hard_due: change.hard_due === undefined ? current.hard_due : change.hard_due,
    soft_target: change.soft_target === undefined ? current.soft_target : change.soft_target,
  };
  const repeats = change.recurrence ? true : change.recurrence === null ? false : Boolean(current.recurrence && (dates.hard_due || dates.soft_target));
  if (repeats && change.show_from) return "繰り返しのタスクの出す日は、recurrence.lead_days で決める";
  // 繰り返さないタスクの出す日は、本人が決める。繰り返しを外したタスクは、いつも出す。
  let shown = change.show_from === undefined ? (current.recurrence ? null : current.show_from) : change.show_from;
  if (shown && dates.hard_due && shown > dates.hard_due) {
    if (change.show_from) return `今やるに出す日（${shown}）は、ハード期限（${dates.hard_due}）より後にできない`;
    // 期限を前に動かして、出す日が期限を過ぎたら、出す日を外す。
    shown = null;
  }
  const once: Schedule = { ...dates, recurrence: null, occurs_on: null, show_from: shown };
  if (change.recurrence) {
    const input = change.recurrence;
    const field = input.date_field ?? (dates.hard_due ? "hard_due" : "soft_target");
    const other = field === "hard_due" ? "soft_target" : "hard_due";
    if (!dates[field] && change[field] === undefined && change[other] === undefined) {
      // 日付の種類だけを変えたら、今ある日付をその欄に移す。
      dates[field] = dates[other];
      dates[other] = null;
    }
    const same = samePattern(current.recurrence, input, dates[field]);
    // 規則が同じなら、基準日と、規則の上での日付を保つ。本人が日付をずらしていても、次の回の数え方は変えない。
    const rule = same ? { ...input, anchor: current.recurrence!.anchor } : input;
    let date = dates[field];
    let occurs_on = same && date ? current.occurs_on : null;
    if (!date) {
      const from = later(input.anchor ?? earliest, earliest);
      date = firstDate(rule, from, field, from);
    } else if (change[field] === undefined && input.basis === "schedule" && !same) {
      // 規則だけを変えて今の日付が規則に合わなくなったら、合う日へ動かす。日付も一緒に渡されたら、その日を使う。
      const from = current.recurrence || date < earliest ? earliest : date;
      const fitted = firstDate(rule, date, field, date) === date ? date : firstDate(rule, date, field, from);
      if (dates[other] && change[other] === undefined) dates[other] = addDays(fitted, daysBetween(date, dates[other]));
      date = fitted;
    }
    dates[field] = date;
    occurs_on ??= date;
    if (input.until && date > input.until) return `終了日（${input.until}）が、次の日付（${date}）より前にある`;
    const recurrence = normalize(rule, rule.anchor ?? date, field);
    return { ...dates, recurrence, occurs_on, show_from: showFrom(recurrence, dates.hard_due, dates.soft_target) };
  }
  const kept = change.recurrence === null ? null : current.recurrence;
  if (!kept || (!dates.hard_due && !dates.soft_target)) return once;
  // 日付を別の欄に移したら、繰り返しもその欄に付いていく。
  const date_field = dates[kept.date_field] ? kept.date_field : dates.hard_due ? "hard_due" : "soft_target";
  const recurrence = { ...kept, date_field };
  return { ...dates, recurrence, occurs_on: current.occurs_on, show_from: showFrom(recurrence, dates.hard_due, dates.soft_target) };
}

/** today に完了したときの次の回。繰り返さないか、終了日を過ぎるなら null。 */
export function nextSchedule(current: Schedule, today: string): Schedule | null {
  const rule = current.recurrence;
  if (!rule) return null;
  const date = current[rule.date_field] ?? today;
  const latest = [today, date, current.occurs_on ?? date].sort().at(-1)!;
  const next = rule.basis === "completion" ? addInterval(rule, today) : firstFrom(rule, addDays(latest, 1));
  if (next.length !== LAST_DATE.length || next > (rule.until ?? LAST_DATE)) return null;
  // もう一方の日付は、間の日数を保って一緒に進める。
  const shift = (other: string | null) => other && addDays(next, daysBetween(date, other));
  const hard_due = rule.date_field === "hard_due" ? next : shift(current.hard_due);
  const soft_target = rule.date_field === "soft_target" ? next : shift(current.soft_target);
  return { hard_due, soft_target, recurrence: rule, occurs_on: next, show_from: showFrom(rule, hard_due, soft_target) };
}

/** 画面や CLI に出す短い文。例: 毎月19日、2週間ごとの土曜、完了の6か月後。 */
export function recurrenceLabel(rule: Recurrence): string {
  const until = rule.until ? `（${rule.until}まで）` : "";
  const every = `${rule.interval}${{ day: "日", week: "週間", month: "か月", year: "年" }[rule.unit]}`;
  if (rule.basis === "completion") return `完了の${every}後${until}`;
  const once = rule.interval === 1;
  const day = rule.unit === "month" && rule.day === 31 ? "末日" : `${rule.day}日`;
  switch (rule.unit) {
    case "day":
      return (once ? "毎日" : `${every}ごと`) + until;
    case "week": {
      const days = rule.weekdays!;
      if (once && days.length === 7) return `毎日${until}`;
      if (once && days.join() === "1,2,3,4,5") return `平日毎日${until}`;
      const names = `${days.map((d) => WEEKDAY_NAMES[d - 1]).join("・")}曜`;
      return (once ? `毎週 ${names}` : `${every}ごとの${names}`) + until;
    }
    case "month":
      return (once ? `毎月${day}` : `${every}ごとの${day}`) + until;
    case "year":
      return (once ? "毎年" : `${every}ごとの`) + `${rule.month}月${day}` + until;
  }
}
