"use client";

import { Button } from "@/components/ui/button";
import { StatusText } from "./page-title";

type Props = {
  /** 読み込み中は null。 */
  count: number | null;
  failed: boolean;
  hasMore: boolean;
  loadingMore: boolean;
  /** 1件も無いときの文。絞り込みの有無で言い分ける。 */
  empty: string;
  /** 続きがあるときの文の頭に置く、並びの言葉（「新しい」「古い」など）。 */
  lead: string;
  onRetry: () => void;
  onMore: () => void;
};

/** 続きを読める一覧の下に出す、状態の一文とボタン。読み込み中・失敗・空・続きあり・全部出した、を言い分ける。 */
export function ListStatus({ count, failed, hasMore, loadingMore, empty, lead, onRetry, onMore }: Props) {
  if (failed) {
    return (
      <div className="flex flex-wrap items-center gap-x-3">
        <StatusText>読み込めませんでした。</StatusText>
        <Button type="button" variant="outline" onClick={onRetry}>
          もう一度読み込む
        </Button>
      </div>
    );
  }
  if (count === null) return <StatusText>読み込み中…</StatusText>;
  if (count === 0) return <StatusText>{empty}</StatusText>;
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3">
      <StatusText>{hasMore ? `${lead}${count}件を出しています。` : `${count}件`}</StatusText>
      {hasMore && (
        <Button type="button" variant="outline" disabled={loadingMore} onClick={onMore}>
          {loadingMore ? "読み込み中…" : "続きを読み込む"}
        </Button>
      )}
    </div>
  );
}
