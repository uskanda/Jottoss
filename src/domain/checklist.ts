// タスクのメモ欄のチェックリスト。行の頭が「- [ ]」か「- [x]」の行を、チェックできる項目として扱う。
// 決まりは plans/memo-checklist/decisions.md にある。保存するのはメモ欄の文字だけである。
// 同じ読み方を、画面は web/src/lib/checklist.ts に持つ。変えるときは両方を直す。

const CHECKED = /^(\s*[-*]) \[[xX]\](?= |$)/gm;

/** チェックをすべて外す。繰り返しの次の回を作るときに使う。 */
export function uncheckAll(memo: string): string {
  return memo.replace(CHECKED, "$1 [ ]");
}
