import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

/**
 * 押して選ぶチップ。絞り込みとタグの選択に使う。
 * 見た目は小さくても、押せる高さは 44px を確保する。選んだ状態は色だけでなく aria-pressed と枠でも示す。
 */
export function ToggleChip({ pressed, className, ...props }: ComponentProps<"button"> & { pressed: boolean }) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      className={cn(
        "inline-flex h-tap items-center rounded-full border px-4 text-sm transition-colors duration-150",
        pressed
          ? "border-primary bg-accent font-medium text-accent-foreground"
          : "border-border bg-card text-muted-foreground hover:bg-accent/60",
        className,
      )}
      {...props}
    />
  );
}
