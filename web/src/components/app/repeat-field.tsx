"use client";

import { useId } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { REPEAT_KINDS, WEEKDAYS, type RepeatForm, type RepeatKind } from "@/lib/recurrence";
import type { DateField, Recurrence } from "@/lib/types";
import { ToggleChip } from "./toggle-chip";

const UNITS: { unit: Recurrence["unit"]; label: string }[] = [
  { unit: "day", label: "日" },
  { unit: "week", label: "週間" },
  { unit: "month", label: "か月" },
  { unit: "year", label: "年" },
];
const LEADS: [number, string][] = [
  [0, "その日から"],
  [1, "前の日から"],
  [3, "3日前から"],
  [7, "7日前から"],
  [14, "14日前から"],
  [30, "30日前から"],
];
const range = (n: number) => Array.from({ length: n }, (_, i) => i + 1);

type Props = {
  value: RepeatForm;
  onChange: (value: RepeatForm) => void;
  /** 各回の日付の種類を変えたとき。日付の欄も合わせて動かす。 */
  onFieldChange: (field: DateField) => void;
};

/** 繰り返しの指定。選んだ種類に要る欄だけを出す。 */
export function RepeatField({ value, onChange, onFieldChange }: Props) {
  const id = useId();
  const set = (change: Partial<RepeatForm>) => onChange({ ...value, ...change });
  const { kind } = value;
  const counted = kind === "interval" || kind === "completion";
  // 選べる値に無い日数（CLI などで付けたもの）は、そのまま選択肢に足す。
  const leads = LEADS.some(([days]) => days === value.leadDays) ? LEADS : [...LEADS, [value.leadDays, `${value.leadDays}日前から`] as [number, string]];

  return (
    <div className="grid gap-3">
      <div className="grid gap-2">
        <Label htmlFor={`${id}-kind`}>繰り返し</Label>
        <NativeSelect id={`${id}-kind`} value={kind} onChange={(e) => set({ kind: e.target.value as RepeatKind })}>
          {REPEAT_KINDS.map((k) => (
            <NativeSelectOption key={k.kind} value={k.kind}>
              {k.label}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </div>

      {counted && (
        <div className="grid grid-cols-2 gap-3">
          <div className="grid gap-2">
            <Label htmlFor={`${id}-interval`}>間隔</Label>
            <Input
              id={`${id}-interval`}
              type="number"
              inputMode="numeric"
              min={1}
              max={999}
              required
              value={value.interval}
              onChange={(e) => set({ interval: e.target.value })}
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor={`${id}-unit`}>単位</Label>
            <NativeSelect id={`${id}-unit`} value={value.unit} onChange={(e) => set({ unit: e.target.value as RepeatForm["unit"] })}>
              {UNITS.map((u) => (
                <NativeSelectOption key={u.unit} value={u.unit}>
                  {u.label}
                  {kind === "completion" ? "後" : "ごと"}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </div>
        </div>
      )}

      {(kind === "weekly" || (kind === "interval" && value.unit === "week")) && (
        <div role="group" aria-label="繰り返す曜日" className="flex flex-wrap gap-2">
          {WEEKDAYS.map((name, i) => {
            const day = i + 1;
            const pressed = value.weekdays.includes(day);
            return (
              <ToggleChip
                key={name}
                pressed={pressed}
                aria-label={`${name}曜`}
                className="min-w-tap justify-center px-0"
                onClick={() => set({ weekdays: pressed ? value.weekdays.filter((d) => d !== day) : [...value.weekdays, day] })}
              >
                {name}
              </ToggleChip>
            );
          })}
        </div>
      )}

      {(kind === "monthly" || kind === "yearly") && (
        <div className="grid grid-cols-2 gap-3">
          {kind === "yearly" && (
            <div className="grid gap-2">
              <Label htmlFor={`${id}-month`}>月</Label>
              <NativeSelect id={`${id}-month`} value={value.month} onChange={(e) => set({ month: Number(e.target.value) })}>
                {range(12).map((m) => (
                  <NativeSelectOption key={m} value={m}>
                    {m}月
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </div>
          )}
          <div className="grid gap-2">
            <Label htmlFor={`${id}-day`}>日</Label>
            <NativeSelect id={`${id}-day`} value={value.day} onChange={(e) => set({ day: Number(e.target.value) })}>
              {range(31).map((d) => (
                <NativeSelectOption key={d} value={d}>
                  {kind === "monthly" && d === 31 ? "末日" : `${d}日`}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </div>
          {kind === "monthly" && value.day > 28 && value.day < 31 && (
            <p className="col-span-2 -mt-1 text-sm text-muted-foreground">{value.day}日が無い月は、月末にします。</p>
          )}
        </div>
      )}

      {kind === "interval" && (
        <div className="grid gap-2">
          <Label htmlFor={`${id}-anchor`}>基準日</Label>
          <Input
            id={`${id}-anchor`}
            type="date"
            value={value.anchor}
            onChange={(e) => set({ anchor: e.target.value })}
            aria-describedby={`${id}-anchor-help`}
          />
          <p id={`${id}-anchor-help`} className="text-sm text-muted-foreground">
            この日から間隔を数えます。空けておくと、最初の回の日付から数えます。
          </p>
        </div>
      )}

      {kind !== "none" && (
        <>
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-2">
              <Label htmlFor={`${id}-field`}>各回の日付</Label>
              <NativeSelect
                id={`${id}-field`}
                value={value.field}
                onChange={(e) => onFieldChange(e.target.value as DateField)}
                aria-describedby={`${id}-help`}
              >
                <NativeSelectOption value="hard_due">ハード期限</NativeSelectOption>
                <NativeSelectOption value="soft_target">目安</NativeSelectOption>
              </NativeSelect>
            </div>
            <div className="grid gap-2">
              <Label htmlFor={`${id}-lead`}>今やるに出す日</Label>
              <NativeSelect id={`${id}-lead`} value={value.leadDays} onChange={(e) => set({ leadDays: Number(e.target.value) })}>
                {leads.map(([days, label]) => (
                  <NativeSelectOption key={days} value={days}>
                    {label}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </div>
          </div>
          <div className="grid gap-2">
            <Label htmlFor={`${id}-until`}>終了日（無くてもよい）</Label>
            <Input id={`${id}-until`} type="date" value={value.until} onChange={(e) => set({ until: e.target.value })} />
          </div>
          <p id={`${id}-help`} className="text-sm text-muted-foreground">
            完了にすると、次の回ができます。上の日付を空けておくと、今日以降の最初の日を入れます。
          </p>
        </>
      )}
    </div>
  );
}
