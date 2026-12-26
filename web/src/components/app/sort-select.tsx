"use client";

import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { LIBRARY_SORTS, parseSort } from "@/lib/library";
import type { LibrarySort } from "@/lib/types";

type Props = {
  id: string;
  /** 読み上げ用の名前（「メディアの並び」など）。 */
  label: string;
  value: LibrarySort;
  onChange: (sort: LibrarySort) => void;
};

/** 一覧の並びを選ぶ欄。見出しの右に置く。選んでいる並びが欄にそのまま出るので、名前は読み上げにだけ付ける。 */
export function SortSelect({ id, label, value, onChange }: Props) {
  return (
    <div className="w-40 shrink-0">
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <NativeSelect id={id} value={value} onChange={(e) => onChange(parseSort(e.target.value))}>
        {Object.entries(LIBRARY_SORTS).map(([sort, { label: name }]) => (
          <NativeSelectOption key={sort} value={sort}>
            {name}
          </NativeSelectOption>
        ))}
      </NativeSelect>
    </div>
  );
}
