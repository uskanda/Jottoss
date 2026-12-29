import { describe, expect, it } from "vitest";
import { readDateWord, suggestDate } from "../src/domain/dateword";

// 日付の語の読み方。決まりは plans/dates/decisions.md にある。

const TODAY = "2026-12-30"; // 水曜

describe("タイトルから日付の語を読む", () => {
  const cases: [string, [string, string, string] | null][] = [
    ["明日 歯医者に電話", ["soft_target", "2026-12-31", "明日"]],
    ["あさって納品", ["soft_target", "2027-01-01", "あさって"]],
    ["今日中に返信", ["soft_target", "2026-12-30", "今日"]],
    ["金曜に資料を送る", ["soft_target", "2027-01-01", "金曜"]],
    ["水曜日に会議", ["soft_target", "2027-01-06", "水曜日"]], // 今日が水曜なら、次の水曜
    ["来週金曜までに見積もり", ["hard_due", "2027-01-08", "来週金曜"]],
    ["今週の土曜に掃除", ["soft_target", "2027-01-02", "今週の土曜"]],
    ["今週月曜の件", null], // 過ぎた日は候補にしない
    ["再来週火曜 打ち合わせ", ["soft_target", "2027-01-12", "再来週火曜"]],
    ["12/31 年賀状〆", ["hard_due", "2026-12-31", "12/31"]],
    ["1/5 仕事始め", ["soft_target", "2027-01-05", "1/5"]], // 過ぎた月日は来年
    ["３月１５日 確定申告の締切", ["hard_due", "2027-03-15", "3月15日"]], // 全角も読む
    ["2027-02-01 までに更新", ["hard_due", "2027-02-01", "2027-02-01"]],
    ["2027年4月1日 入社", ["soft_target", "2027-04-01", "2027年4月1日"]],
    ["月末に請求書", ["soft_target", "2026-12-31", "月末"]],
    ["来月末まで 家賃の更新", ["hard_due", "2027-01-31", "来月末"]],
    ["年末の大掃除", ["soft_target", "2026-12-31", "年末"]],
    ["週末に買い出し", ["soft_target", "2027-01-02", "週末"]],
    ["来週末 旅行の準備", ["soft_target", "2027-01-09", "来週末"]],
    ["3日後に確認", ["soft_target", "2027-01-02", "3日後"]],
    ["2週間後に再検査", ["soft_target", "2027-01-13", "2週間後"]],
    ["5日 振込期限", ["hard_due", "2027-01-05", "5日"]],
    ["31日に支払い", ["soft_target", "2026-12-31", "31日"]],
    // 読まないもの
    ["牛乳を買う", null],
    ["毎週金曜のごみ出し", null],
    ["毎月25日の振込", null],
    ["3日間の出張の準備", null],
    ["2/30 に何か", null],
    ["結末を書く", null],
    ["1日1回ストレッチ", null],
  ];
  it.each(cases)("%s", (title, expected) => {
    const found = suggestDate(title, TODAY);
    expect(found && [found.field, found.date, found.phrase]).toEqual(expected);
  });

  it("うるう日は、次にその日がある年にする", () => {
    expect(suggestDate("2/29 に確認", TODAY)?.date).toBe("2028-02-29");
  });

  it("日曜に書いた今週末は、その日にする", () => {
    expect(suggestDate("今週末に片付け", "2027-01-03")?.date).toBe("2027-01-03");
  });
});

describe("値の全体が日付の語なら読む", () => {
  it.each([
    ["明日", "2026-12-31"],
    ["来週金曜", "2027-01-08"],
    ["12/31", "2026-12-31"],
    ["月末", "2026-12-31"],
    [" 金曜 ", "2027-01-01"],
  ])("%s", (value, date) => expect(readDateWord(value, TODAY)).toBe(date));

  it.each(["明日まで", "そのうち", "", "金曜と土曜"])("「%s」は読まない", (value) => expect(readDateWord(value, TODAY)).toBeNull());
});
