// jt の --repeat に書く文を、API の繰り返しの規則にする。Node 24 の型除去でそのまま動く書き方だけを使う。

export type Rule = {
  unit: "day" | "week" | "month" | "year";
  interval?: number;
  basis?: "completion";
  weekdays?: number[];
  month?: number;
  day?: number;
};

const WEEKDAYS = "月火水木金土日";
const UNITS: Record<string, Rule["unit"]> = { 日: "day", 週: "week", 週間: "week", か月: "month", ヶ月: "month", カ月: "month", ヵ月: "month", 月: "month", 年: "year" };

/** 「月水」「月・水」「土曜」「月曜日と木曜日」を曜日の数にする。曜日の名前でなければ null。 */
function weekdays(text: string): number[] | null {
  const names = text.replace(/曜日?/g, "").replace(/[・、,と\s]/g, "");
  if (names === "平日") return [1, 2, 3, 4, 5];
  const days = [...names].map((name) => WEEKDAYS.indexOf(name) + 1);
  return days.length > 0 && !days.includes(0) ? days : null;
}

/** 「10月31日」「19日」「末日」「月末」を月と日にする。月末は31日で表す。 */
function monthDay(text: string): { month?: number; day: number } | null {
  if (/^(末日|月末|末)$/.test(text)) return { day: 31 };
  const found = /^(?:(\d{1,2})月)?(\d{1,2})日$/.exec(text);
  if (!found) return null;
  return { ...(found[1] ? { month: Number(found[1]) } : {}), day: Number(found[2]) };
}

/**
 * 読める文: 毎日、平日、毎週土曜、月・水、毎月19日、毎月末日、毎年10月31日、3日ごと、2週間ごとの土曜、3か月ごとの10日、完了の6か月後。
 * 読めなければ null を返す。値の範囲は API が確かめる。
 */
export function parseRepeat(given: string): Rule | null {
  const text = given.normalize("NFKC").replace(/\s+/g, "");
  if (text === "毎日") return { unit: "day" };
  if (text === "平日" || text === "平日毎日" || text === "毎平日") return { unit: "week", weekdays: [1, 2, 3, 4, 5] };
  const after = /^完了(?:して|した日)?(?:から|の)?(\d+)(日|週間?|[かヶカヵ]月|年)後?$/.exec(text);
  if (after) return { unit: UNITS[after[2]!]!, interval: Number(after[1]), basis: "completion" };
  if (text === "隔週") return { unit: "week", interval: 2 };

  const every = /^(?:(\d+)(日|週間?|[かヶカヵ]月|年)(?:ごと|毎|おき)|(隔週)|毎(日|週|月|年))の?(.*)$/.exec(text);
  if (!every) {
    const days = weekdays(text);
    return days && { unit: "week", weekdays: days };
  }
  // 「2日おき」は、間に2日をはさむのか2日ごとなのかが人によって違うので読まない。
  if (every[1] && text.includes("おき")) return null;
  const unit = every[3] ? "week" : UNITS[(every[2] ?? every[4])!]!;
  const interval = every[3] ? 2 : Number(every[1] ?? 1);
  const rule: Rule = interval === 1 ? { unit } : { unit, interval };
  const rest = every[5]!;
  if (!rest) return rule;
  if (unit === "week") {
    const days = weekdays(rest);
    return days && { ...rule, weekdays: days };
  }
  const date = unit === "day" ? null : monthDay(rest);
  if (!date || (unit === "year") !== (date.month !== undefined)) return null;
  return { ...rule, ...date };
}
