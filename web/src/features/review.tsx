"use client";

import { Bell, BellOff } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useApp } from "@/components/app/app-provider";
import { PageTitle, StatusText } from "@/components/app/page-title";
import { StatusBadge, taskMeta } from "@/components/app/task-row";
import { Button } from "@/components/ui/button";
import { useScreenData } from "@/hooks/use-screen-data";
import { addedWhen } from "@/lib/added";
import { api } from "@/lib/api";
import { readPush, startPush, stopPush, type PushState } from "@/lib/push";
import { STATUS_LABEL, type ReviewAction, type ReviewItem, type WeeklyReview } from "@/lib/types";
import { cn } from "@/lib/utils";

const CHOICES: { action: ReviewAction; label: string; result: string }[] = [
  { action: "keep", label: "続ける", result: "続けることにしました" },
  { action: "someday", label: "いつか", result: "いつかに回しました" },
  { action: "drop", label: "捨てる", result: "捨てました" },
];

/** 今週のレビュー。3〜5件だけを、続ける・いつか・捨てるに仕分ける。 */
export function ReviewView() {
  const { loadProjects, showError } = useApp();
  const [review, setReview] = useState<WeeklyReview | null>(null);

  const read = useCallback(async () => {
    const [data] = await Promise.all([api.review(), loadProjects()]);
    return () => setReview(data);
  }, [loadProjects]);
  const { changed } = useScreenData(read, showError);

  const sorted = (item: ReviewItem, dropped: number) => {
    changed();
    setReview((r) => r && { ...r, dropped_this_week: dropped, tasks: r.tasks.map((t) => (t.id === item.id ? item : t)) });
  };

  return (
    <section aria-labelledby="review-title">
      <PageTitle>
        <span id="review-title">今週のレビュー</span> <span className="text-base font-normal text-muted-foreground">{review?.week}</span>
      </PageTitle>
      <div className="my-3 rounded-xl bg-accent px-4 py-3 text-accent-foreground">
        <p>
          今週捨てた <strong className="text-2xl tabular-nums">{review?.dropped_this_week ?? 0}</strong> 件
        </p>
        <p className="text-sm text-muted-foreground">捨てるのは、やらないと決められたということです。</p>
      </div>
      {review?.backup?.stale && (
        <p role="status" className="my-3 rounded-xl border border-destructive/40 px-4 py-3 text-sm">
          毎日のバックアップが止まっています（{review.backup.latest ? `最新は ${review.backup.latest}` : "まだ1つもありません"}）。
        </p>
      )}
      <StatusText>
        {!review ? "読み込み中…" : review.tasks.length ? "1件ずつ、続ける・いつか・捨てるを選んでください。" : "今週見直すものはありません。"}
      </StatusText>
      <ul aria-label="今週見直すもの" className="grid gap-3">
        {review?.tasks.map((item) => <ReviewCard key={`${review.week}-${item.id}`} item={item} onSorted={sorted} />)}
      </ul>
      <p className="mt-4 text-sm text-muted-foreground">選ばなかったものはそのまま残り、4週間後にまた候補になります。</p>
      <PushRow />
    </section>
  );
}

function ReviewCard({ item, onSorted }: { item: ReviewItem; onSorted: (item: ReviewItem, dropped: number) => void }) {
  const { projects, showError } = useApp();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const meta = taskMeta(item, projects);

  const choose = async (choice: (typeof CHOICES)[number]) => {
    setBusy(true);
    try {
      const data = await api.sort(item.id, choice.action);
      setResult(choice.result);
      onSorted({ ...data.task, reviewed: true }, data.dropped_this_week);
    } catch (e) {
      setBusy(false);
      showError(e);
    }
  };

  return (
    <li className={cn("rounded-xl border border-border bg-card p-4 transition-opacity duration-300", item.reviewed && "opacity-70")}>
      <p className="font-medium [overflow-wrap:anywhere]">
        <StatusBadge>{STATUS_LABEL[item.status]}</StatusBadge>
        {item.title}
      </p>
      {meta && <p className="text-sm text-muted-foreground">{meta}</p>}
      <p className="text-sm text-muted-foreground">{addedWhen(item.created_at)}</p>
      {item.reviewed ? (
        <p role="status" className="mt-2 text-muted-foreground">
          {result ?? `仕分け済み（今は${STATUS_LABEL[item.status]}）`}
        </p>
      ) : (
        <div className="mt-3 grid grid-cols-3 gap-2">
          {CHOICES.map((choice) => (
            <Button key={choice.action} variant={choice.action === "keep" ? "default" : "outline"} disabled={busy} onClick={() => choose(choice)}>
              {choice.label}
            </Button>
          ))}
        </div>
      )}
    </li>
  );
}

const PUSH_NOTE: Record<PushState, string> = {
  unsupported: "",
  off: "日曜20時に、見直すものがある週だけ通知できます。",
  on: "日曜20時に、見直すものがある週だけ通知します。",
  denied: "通知が許可されていません。ブラウザかOSの設定で許可してから、もう一度押してください。",
};

/** 週次レビューの通知の付け外し。購読は端末ごとなので、この画面で切り替える。 */
function PushRow() {
  const { showError } = useApp();
  const [state, setState] = useState<PushState | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    readPush().then(setState, (e) => {
      setState("unsupported");
      showError(e);
    });
  }, [showError]);

  if (!state || state === "unsupported") return null;
  const on = state === "on";
  const toggle = async () => {
    setBusy(true);
    try {
      setState(await (on ? stopPush() : startPush()));
    } catch (e) {
      showError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border pt-3">
      <p className="flex-1 text-sm text-muted-foreground">{PUSH_NOTE[state]}</p>
      <Button variant="outline" disabled={busy} onClick={toggle}>
        {on ? <BellOff aria-hidden /> : <Bell aria-hidden />}
        {on ? "通知をやめる" : "日曜20時に通知を受け取る"}
      </Button>
    </div>
  );
}
