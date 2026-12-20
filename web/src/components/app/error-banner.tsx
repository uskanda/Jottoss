"use client";

import { TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";

export type ShownError = { message: string; reload: boolean };

/** 操作の失敗を画面の上に出す。利用者が閉じるまで残す。 */
export function ErrorBanner({ error, onClose }: { error: ShownError | null; onClose: () => void }) {
  if (!error) return null;
  return (
    <div
      role="alert"
      className="mx-auto mt-3 flex max-w-xl items-start gap-3 rounded-lg border border-destructive/40 bg-card px-4 py-3 text-destructive"
    >
      <TriangleAlert aria-hidden className="mt-1 size-5 shrink-0" />
      <p className="flex-1 py-1">{error.message}</p>
      <div className="flex shrink-0 flex-wrap justify-end">
        {error.reload && (
          <Button variant="link" className="text-destructive" onClick={() => window.location.reload()}>
            再読み込み
          </Button>
        )}
        <Button variant="link" className="text-destructive" onClick={onClose}>
          閉じる
        </Button>
      </div>
    </div>
  );
}
