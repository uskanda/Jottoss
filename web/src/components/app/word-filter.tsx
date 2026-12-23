"use client";

import { useEffect, useState } from "react";
import { Input } from "@/components/ui/input";

const DEBOUNCE_MS = 250;

type Props = {
  id: string;
  /** 読み上げに使う欄の名前（「メディアを語で絞り込む」）。 */
  label: string;
  placeholder: string;
  /** 今の絞り込みの語。URL に置いた値を渡す。 */
  value: string;
  onChange: (word: string) => void;
};

/** 一覧を語で絞り込む欄。打ち終わって少し待ってから onChange を呼ぶ。 */
export function WordFilter({ id, label, placeholder, value, onChange }: Props) {
  const [text, setText] = useState(value);
  const [synced, setSynced] = useState(value);
  /** この欄から最後に伝えた語。値がこれに変わったのなら、自分で打った結果である。 */
  const [sent, setSent] = useState(value);
  // 戻る操作やリンクで外から値が変わったら、欄も合わせる。
  // 自分で伝えた語が戻ってきただけのときは合わせない。続けて打った文字を消さないためである。
  if (synced !== value) {
    setSynced(value);
    if (value !== sent) setText(value);
  }

  const tell = (word: string) => {
    setSent(word);
    onChange(word);
  };

  useEffect(() => {
    const word = text.trim();
    if (word === value) return;
    const timer = setTimeout(() => {
      setSent(word);
      onChange(word);
    }, DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [text, value, onChange]);

  return (
    <form
      role="search"
      className="my-3"
      onSubmit={(e) => {
        e.preventDefault();
        tell(text.trim());
      }}
    >
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <Input id={id} type="search" enterKeyHint="search" placeholder={placeholder} value={text} onChange={(e) => setText(e.target.value)} />
    </form>
  );
}
