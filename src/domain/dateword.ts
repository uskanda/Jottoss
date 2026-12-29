import { addDays } from "./time";
import type { DateField } from "./recurrence";

// 日付の語（明日、金曜、来週金曜、12/31、月末 など）を、決まった規則で日付にする。LLM には計算させない。
// 決まりは plans/dates/decisions.md にある。日付はすべて東京の日付 YYYY-MM-DD で扱う。

const WEEKDAYS = "月火水木金土日";
const pad = (n: number, width = 2) => String(n).padStart(width, "0");
const parts = (date: string) => date.split("-").map(Number) as [number, number, number];
const daysIn = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();
/** 月曜が0、日曜が6。 */
const weekdayOf = (date: string) => (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;
const monday = (date: string) => addDays(date, -weekdayOf(date));

/** 年月日が本当にある日なら日付にする。 */
function ymd(year: number, month: number, day: number): string | null {
  if (year < 1 || year > 9999 || month < 1 || month > 12 || day < 1 || day > daysIn(year, month)) return null;
  return `${pad(year, 4)}-${pad(month)}-${pad(day)}`;
}

/** 0年1月から数えた月の、その日。その日が無い月なら null。 */
function inMonth(monthIndex: number, day: number): string | null {
  return ymd(Math.floor(monthIndex / 12), (monthIndex % 12) + 1, day);
}

const lastOfMonth = (monthIndex: number) => inMonth(monthIndex, daysIn(Math.floor(monthIndex / 12), (monthIndex % 12) + 1))!;

type Rule = { pattern: RegExp; resolve: (m: RegExpExecArray, today: string) => string | null };

// 「毎週金曜」「毎月25日」のような繰り返しの言い方は、日付として読まない。
const NOT_REPEAT = "(?<!毎|毎週|隔週|毎月|毎年)";
const WEEK_OFFSET: Record<string, number> = { 今週: 0, 来週: 7, 再来週: 14 };

/** 上から順に試す。同じ位置では、先に書いた規則が勝つ。 */
const RULES: Rule[] = [
  { pattern: /(?<!\d)(\d{4})[/-](\d{1,2})[/-](\d{1,2})(?!\d)/y, resolve: (m) => ymd(Number(m[1]), Number(m[2]), Number(m[3])) },
  { pattern: /(?<!\d)(\d{4})年(\d{1,2})月(\d{1,2})日/y, resolve: (m) => ymd(Number(m[1]), Number(m[2]), Number(m[3])) },
  {
    // 年の無い月日は、今日以降で最初に来るその日にする。
    pattern: new RegExp(`${NOT_REPEAT}(?<![\\d/])(\\d{1,2})(?:月(\\d{1,2})日|/(\\d{1,2})(?![\\d/]))`, "y"),
    resolve: (m, today) => {
      const [year] = parts(today);
      const candidates = [year, year + 1, year + 2, year + 3, year + 4].map((y) => ymd(y, Number(m[1]), Number(m[2] ?? m[3])));
      return candidates.find((d) => d !== null && d >= today) ?? null;
    },
  },
  { pattern: /(?<!\d)(\d{1,3})日後/y, resolve: (m, today) => addDays(today, Number(m[1])) },
  { pattern: /(?<!\d)(\d{1,2})週間後/y, resolve: (m, today) => addDays(today, Number(m[1]) * 7) },
  { pattern: /明後日|あさって/y, resolve: (_, today) => addDays(today, 2) },
  { pattern: /明日|あした/y, resolve: (_, today) => addDays(today, 1) },
  { pattern: /今日|きょう|本日/y, resolve: (_, today) => today },
  {
    // 「3月末」は、今日以降で最初に来るその月の末日にする。
    pattern: new RegExp(`${NOT_REPEAT}(?<![\\d/年])(\\d{1,2})月末`, "y"),
    resolve: (m, today) => {
      const month = Number(m[1]);
      if (month < 1 || month > 12) return null;
      const [year] = parts(today);
      return [year, year + 1].map((y) => lastOfMonth(y * 12 + month - 1)).find((d) => d >= today) ?? null;
    },
  },
  {
    // 「先月末」「再来月末」「2027年3月末」のように、前の語を読めないときは「月末」だけを拾わない。
    pattern: new RegExp(`${NOT_REPEAT}(?<!再)(今月|来月)?末(?!日)|${NOT_REPEAT}(?<![先来今再\\d])月末`, "y"),
    resolve: (m, today) => {
      // 「末」だけでは読まない。「今月末」「来月末」「月末」だけを読む。
      if (m[0] === "末") return null;
      const [year, month] = parts(today);
      return lastOfMonth(year * 12 + month - 1 + (m[1] === "来月" ? 1 : 0));
    },
  },
  { pattern: /(?<![毎来去昨\d])年末/y, resolve: (_, today) => ymd(parts(today)[0], 12, 31) },
  {
    // 「今週」「来週」「再来週」は月曜始まりの週で数える。付かなければ、明日以降で最初のその曜日にする。
    // 過ぎた「今週月曜」を、次の月曜として読み直さない。
    pattern: new RegExp(`${NOT_REPEAT}(?<!今週の?|来週の?|先週の?)(今週|来週|再来週)?の?([${WEEKDAYS}])曜日?`, "y"),
    resolve: (m, today) => {
      const day = WEEKDAYS.indexOf(m[2]!);
      if (m[1]) {
        const date = addDays(monday(today), WEEK_OFFSET[m[1]]! + day);
        return date >= today ? date : null;
      }
      return addDays(today, ((day - weekdayOf(today) + 6) % 7) + 1);
    },
  },
  {
    // 週末は土曜にする。日曜に書いた「今週末」は、その日にする。
    pattern: new RegExp(`${NOT_REPEAT}(?<![再先])(今|来)?(?<!再来|先)週末`, "y"),
    resolve: (m, today) => {
      if (m[1] === "来") return addDays(monday(today), 12);
      return weekdayOf(today) === 6 ? today : addDays(monday(today), 5);
    },
  },
  {
    // 日だけは、今日以降で最初に来るその日にする。「3日間」「2日目」のような数え方は読まない。
    pattern: new RegExp(`${NOT_REPEAT}(?<![\\d月/])(\\d{1,2})日(?![間後前目中以分\\d]|ごと|おき)`, "y"),
    resolve: (m, today) => {
      const [year, month] = parts(today);
      const index = year * 12 + month - 1;
      return [index, index + 1, index + 2].map((i) => inMonth(i, Number(m[1]))).find((d) => d !== null && d >= today) ?? null;
    },
  },
];

/** 本当の締切を表す語。タイトルにあれば、読んだ日付をハード期限の候補にする。 */
const DEADLINE = /まで|〆|締切|締め切り|締切り|しめきり|期限|必着/;

type Found = { date: string; phrase: string; start: number; end: number };

function scan(text: string, today: string, from: number): Found | null {
  for (let start = from; start < text.length; start++) {
    for (const { pattern, resolve } of RULES) {
      pattern.lastIndex = start;
      const m = pattern.exec(text);
      if (!m) continue;
      const date = resolve(m, today);
      if (date) return { date, phrase: m[0], start, end: start + m[0].length };
    }
  }
  return null;
}

/** 全角の数字や記号を半角にそろえる。 */
const normalize = (text: string) => text.normalize("NFKC");

export type DateSuggestion = {
  /** 入れる欄の候補。締切の語があればハード期限、無ければ目安。 */
  field: DateField;
  date: string;
  /** タイトルの中の、日付として読んだところ。 */
  phrase: string;
};

/**
 * タイトルから日付の語を1つ読む。最初に出てくるものを使う。無ければ null。
 * today は、その語を書いた日（東京の日付）。
 */
export function suggestDate(title: string, today: string): DateSuggestion | null {
  const text = normalize(title);
  const found = scan(text, today, 0);
  if (!found) return null;
  return { field: DEADLINE.test(text) ? "hard_due" : "soft_target", date: found.date, phrase: found.phrase };
}

/** 文字列の全体が日付の語なら、その日付。`--due 明日` のような値に使う。 */
export function readDateWord(value: string, today: string): string | null {
  const text = normalize(value).trim();
  const found = scan(text, today, 0);
  return found && found.start === 0 && found.end === text.length ? found.date : null;
}
