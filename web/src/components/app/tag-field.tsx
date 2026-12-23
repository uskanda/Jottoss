"use client";

import { useEffect, useState } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api } from "@/lib/api";
import { splitTags } from "@/lib/tags";
import { ToggleChip } from "./toggle-chip";

/** メディアとブックマークで、押して付けられるように出すタグの数。取り込みが付けるタグは多くなるので、よく使うものに絞る。 */
const LIBRARY_TAGS = 12;

type Props = {
  id: string;
  value: string;
  onChange: (text: string) => void;
  /** メディアかブックマークのタグを出すときに渡す。省くと、タスク・プロジェクト・メモのタグを出す。 */
  kind?: "media" | "bookmark";
};

/** タグの欄。打って入れるほか、使っているタグを押して付け外しできる。タスク・メモ・メディア・ブックマークのダイアログで使う。 */
export function TagField({ id, value, onChange, kind }: Props) {
  const [knownTags, setKnownTags] = useState<string[]>([]);

  // 使っているタグは後から出す。読めなくても、手で打てば付けられる。
  useEffect(() => {
    api.listTags(kind).then(
      ({ tags }) => {
        const shown = kind ? [...tags].sort((a, b) => b.count - a.count).slice(0, LIBRARY_TAGS) : tags;
        setKnownTags(shown.map((t) => t.name));
      },
      () => {},
    );
  }, [kind]);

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
