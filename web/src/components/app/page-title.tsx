import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export function PageTitle({ children, className }: { children: ReactNode; className?: string }) {
  return <h1 className={cn("mt-4 mb-2 text-xl font-semibold", className)}>{children}</h1>;
}

/** 状態や空の一覧を伝える一文。読み上げにも届くよう role="status" にする。 */
export function StatusText({ children }: { children: ReactNode }) {
  if (!children) return null;
  return (
    <p role="status" className="py-3 text-muted-foreground">
      {children}
    </p>
  );
}
