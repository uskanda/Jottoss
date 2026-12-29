// タスクのメモ欄のチェックリスト。メモ欄の文字を行に分け、「- [ ]」「- [x]」で始まる行をチェックできる項目として扱う。
// 保存するのは文字だけで、データの形は増やさない。Android・CLI・MCP は同じ文字をそのまま読み書きする。
// 同じ読み方を、サーバーは src/domain/checklist.ts に持つ。変えるときは両方を直す。

export type TextLine = { kind: "text"; text: string };
export type CheckLine = {
  kind: "check";
  checked: boolean;
  text: string;
  /** 字下げと行頭の記号（- か *）。書き戻すときにそのまま使う。 */
  lead: string;
};
export type MemoLine = TextLine | CheckLine;

const CHECK = /^(\s*[-*]) \[([ xX])\](?: (.*))?$/;

export function parseMemo(memo: string): MemoLine[] {
  return memo.split("\n").map((line): MemoLine => {
    const m = CHECK.exec(line);
    return m ? { kind: "check", lead: m[1]!, checked: m[2] !== " ", text: m[3] ?? "" } : { kind: "text", text: line };
  });
}

export function formatMemo(lines: MemoLine[]): string {
  return lines
    .map((line) => (line.kind === "text" ? line.text : `${line.lead} [${line.checked ? "x" : " "}]${line.text ? ` ${line.text}` : ""}`))
    .join("\n");
}

export const newCheck = (text = ""): CheckLine => ({ kind: "check", checked: false, text, lead: "-" });

/** 画面に出すまとまり。続いた文の行は1つの欄にまとめ、チェックの項目は1行ずつ出す。 */
export type MemoBlock =
  | { kind: "text"; start: number; count: number; text: string }
  | { kind: "check"; start: number; count: 1; line: CheckLine };

export function toBlocks(lines: MemoLine[]): MemoBlock[] {
  const blocks: MemoBlock[] = [];
  lines.forEach((line, i) => {
    const last = blocks.at(-1);
    if (line.kind === "check") blocks.push({ kind: "check", start: i, count: 1, line });
    else if (last?.kind === "text") blocks[blocks.length - 1] = { ...last, count: last.count + 1, text: `${last.text}\n${line.text}` };
    else blocks.push({ kind: "text", start: i, count: 1, text: line.text });
  });
  return blocks;
}

/** start から count 行を、replacement に置き換える。1行も残らなければ、空の文の行を1つ置く。 */
export function replaceLines(lines: MemoLine[], start: number, count: number, replacement: MemoLine[]): MemoLine[] {
  const next = [...lines.slice(0, start), ...replacement, ...lines.slice(start + count)];
  return next.length > 0 ? next : [{ kind: "text", text: "" }];
}

/** 最後にチェックの項目を足す。最後が空の文の行なら、その行を項目にする。足した行の番号も返す。 */
export function appendCheck(lines: MemoLine[]): { lines: MemoLine[]; line: number } {
  const last = lines.at(-1);
  const blank = last?.kind === "text" && last.text.trim() === "";
  const next = blank ? [...lines.slice(0, -1), newCheck()] : [...lines, newCheck()];
  return { lines: next, line: next.length - 1 };
}

/** チェックの項目の数と、済んだ数。項目が無ければ null。 */
export function progress(memo: string | null): { done: number; total: number } | null {
  const checks = parseMemo(memo ?? "").filter((line) => line.kind === "check");
  return checks.length > 0 ? { done: checks.filter((line) => line.checked).length, total: checks.length } : null;
}
