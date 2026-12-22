"use client";

import { useEffect, useState } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api } from "@/lib/api";
import { splitTags } from "@/lib/tags";
import { ToggleChip } from "./toggle-chip";

/** タグの欄。打って入れるほか、使っているタグを押して付け外しできる。タスクとメモのダイアログで使う。 */
export function TagField({ id, value, onChange }: { id: string; value: string; onChange: (text: string) => void }) {
  const [knownTags, setKnownTags] = useState<string[]>([]);

  // 使っているタグは後から出す。読めなくても、手で打てば付けられる。
  useEffect(() => {
    api.listTags().then(
      ({ tags }) => setKnownTags(tags.map((t) => t.name)),
      () => {},
    );
  }, []);

  const chosen = new Set(splitTags(value));
  const toggle = (name: string) => {
    const now = splitTags(value);
    onChange((now.includes(name) ? now.filter((t) => t !== name) : [...now, name]).join(" "));
  };

  return (
    <div className="grid gap-2">
      <Label htmlFor={id}>タグ</Label>
      <Input
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="スペースで区切る"
        aria-describedby={knownTags.length ? `${id}-help` : undefined}
      />
      {knownTags.length > 0 && (
        <>
          <div role="group" aria-label="使っているタグ" className="flex flex-wrap gap-2">
            {knownTags.map((name) => (
              <ToggleChip key={name} pressed={chosen.has(name)} onClick={() => toggle(name)}>
                #{name}
              </ToggleChip>
            ))}
          </div>
          <p id={`${id}-help`} className="text-sm text-muted-foreground">
            使っているタグは、押すと付け外しできます。
          </p>
        </>
      )}
    </div>
  );
}
