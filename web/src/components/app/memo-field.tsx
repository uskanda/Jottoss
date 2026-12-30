"use client";

import { ListChecks, Type, X } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import { appendCheck, formatMemo, newCheck, parseMemo, replaceLines, toBlocks, type CheckLine, type MemoLine } from "@/lib/checklist";
import { cn } from "@/lib/utils";

type Props = {
  id: string;
  value: string;
  onChange: (memo: string) => void;
  /** チェックを付け外ししたとき。直した後のメモ欄の全文を渡す。呼ぶ側がすぐ保存する。 */
  onToggle: (memo: string) => void;
  disabled?: boolean;
};

/** フォーカスを移す先。行の番号と、その行の中の文字の位置。 */
type Focus = { line: number; caret: number | "end" };

/**
 * タスクのメモ欄。文はそのまま書き、「- [ ]」で始まる行はチェックできる項目として出す。
 * 項目は下のボタンでも、行の頭に「- [ ]」と書いても作れる。保存するのは文字だけである（web/src/lib/checklist.ts）。
 */
export function MemoField({ id, value, onChange, onToggle, disabled }: Props) {
  const [raw, setRaw] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const focus = useRef<Focus | null>(null);
  const lines = parseMemo(value);
  const blocks = toBlocks(lines);
  const hasChecks = lines.some((line) => line.kind === "check");

  // 行を足したり種類を変えたりした後、その行に入力を続けられるようにする。
  useEffect(() => {
    const wanted = focus.current;
    if (!wanted) return;
    focus.current = null;
    const fields = root.current?.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("[data-start]") ?? [];
    for (const field of fields) {
      const start = Number(field.dataset.start);
      const count = Number(field.dataset.count);
      if (wanted.line < start || wanted.line >= start + count) continue;
      // 文の欄は何行かをまとめているので、その行が始まる位置まで数える。
      const before = field.value.split("\n").slice(0, wanted.line - start);
      const lineStart = before.reduce((n, text) => n + text.length + 1, 0);
      const lineText = field.value.split("\n")[wanted.line - start] ?? "";
      const caret = lineStart + (wanted.caret === "end" ? lineText.length : wanted.caret);
      field.focus();
      field.setSelectionRange(caret, caret);
      return;
    }
  });

  const commit = (next: MemoLine[], to?: Focus) => {
    if (to) focus.current = to;
    onChange(formatMemo(next));
  };

  const editText = (start: number, count: number, text: string) => {
    const edited = parseMemo(text);
    // 文の欄で「- [ ]」と書いた行は項目になる。続きをその項目に書けるようにする。
    const made = edited.findIndex((line) => line.kind === "check");
    commit(replaceLines(lines, start, count, edited), made === -1 ? undefined : { line: start + made, caret: "end" });
  };

  const editCheck = (index: number, line: CheckLine, text: string) => {
    // 「- [ ] 」と打った続きの空白は、項目の文に入れない。
    commit(replaceLines(lines, index, 1, [{ ...line, text: line.text === "" ? text.trimStart() : text }]));
  };

  const toggle = (index: number, line: CheckLine, checked: boolean) => {
    onToggle(formatMemo(replaceLines(lines, index, 1, [{ ...line, checked }])));
  };

  const remove = (index: number) => {
    const previous = lines[index - 1];
    commit(replaceLines(lines, index, 1, []), previous ? { line: index - 1, caret: "end" } : { line: 0, caret: 0 });
  };

  const add = () => {
    const appended = appendCheck(lines);
    commit(appended.lines, { line: appended.line, caret: 0 });
  };

  const onCheckKey = (event: KeyboardEvent<HTMLInputElement>, index: number, line: CheckLine) => {
    // 日本語の変換を確定する Enter では、行を分けない。
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    const input = event.currentTarget;
    if (event.key === "Enter") {
      // フォームを送らない。Enter は次の項目を作る。
      event.preventDefault();
      if (line.text === "") {
        // 空の項目で Enter を押すと、リストを抜けて文の行になる。
        commit(replaceLines(lines, index, 1, [{ kind: "text", text: "" }]), { line: index, caret: 0 });
        return;
      }
      const at = input.selectionStart ?? line.text.length;
      const split = [{ ...line, text: line.text.slice(0, at) }, { ...newCheck(line.text.slice(at)), lead: line.lead }];
      commit(replaceLines(lines, index, 1, split), { line: index + 1, caret: 0 });
    }
    if (event.key === "Backspace" && line.text === "") {
      event.preventDefault();
      remove(index);
    }
  };

  if (raw) {
    return (
      <div className="grid gap-2">
        <Textarea id={id} value={value} onChange={(e) => onChange(e.target.value)} rows={5} disabled={disabled} aria-describedby={`${id}-help`} />
        <Toolbar>
          <Button type="button" variant="outline" onClick={() => setRaw(false)}>
            <ListChecks aria-hidden />
            チェックで見る
          </Button>
        </Toolbar>
        <p id={`${id}-help`} className="text-sm text-muted-foreground">
          行の頭に「- [ ]」と書くと、チェックできる項目になります。済んだ項目は「- [x]」です。
        </p>
      </div>
    );
  }

  return (
    <div ref={root} className="grid gap-2">
      <div className="grid gap-1">
        {blocks.map((block, i) =>
          block.kind === "text" ? (
            <Textarea
              key={`text-${i}`}
              // 見える名前（Label）は、最初の文の欄に付ける。
              id={i === blocks.findIndex((b) => b.kind === "text") ? id : undefined}
              aria-label={i === blocks.findIndex((b) => b.kind === "text") ? undefined : "メモの続き"}
              data-start={block.start}
              data-count={block.count}
              value={block.text}
              onChange={(e) => editText(block.start, block.count, e.target.value)}
              rows={hasChecks ? 1 : 3}
              disabled={disabled}
              className={cn(hasChecks && "min-h-tap")}
            />
          ) : (
            <div key={`check-${i}`} className="flex items-center gap-1">
              <label className="grid size-tap shrink-0 cursor-pointer place-items-center">
                <Checkbox
                  checked={block.line.checked}
                  onCheckedChange={(checked) => toggle(block.start, block.line, checked === true)}
                  disabled={disabled}
                  aria-label={`「${block.line.text || "名前の無い項目"}」を済みにする`}
                  className="size-5"
                />
              </label>
              <input
                type="text"
                data-start={block.start}
                data-count={1}
                value={block.line.text}
                onChange={(e) => editCheck(block.start, block.line, e.target.value)}
                onKeyDown={(e) => onCheckKey(e, block.start, block.line)}
                disabled={disabled}
                aria-label="チェックの項目"
                enterKeyHint="next"
                className={cn(
                  "h-tap min-w-0 flex-1 rounded-md border border-transparent bg-transparent px-2 text-base outline-none",
                  "hover:border-input focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50",
                  block.line.checked && "text-muted-foreground line-through",
                )}
              />
              <button
                type="button"
                onClick={() => remove(block.start)}
                disabled={disabled}
                aria-label={`「${block.line.text || "名前の無い項目"}」を項目から外す`}
                className="grid size-tap shrink-0 place-items-center rounded-full text-muted-foreground hover:text-foreground"
              >
                <X aria-hidden className="size-4" />
              </button>
            </div>
          ),
        )}
      </div>
      <Toolbar>
        <Button type="button" variant="outline" onClick={add} disabled={disabled}>
          <ListChecks aria-hidden />
          チェック項目を足す
        </Button>
        {hasChecks && (
          <Button type="button" variant="ghost" className="text-muted-foreground" onClick={() => setRaw(true)}>
            <Type aria-hidden />
            文字で直す
          </Button>
        )}
      </Toolbar>
    </div>
  );
}

function Toolbar({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-wrap gap-2">{children}</div>;
}
