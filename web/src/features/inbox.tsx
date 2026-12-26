"use client";

import { ListTodo, Paperclip, X } from "lucide-react";
import { useCallback, useRef, useState, type FormEvent } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { useApp } from "@/components/app/app-provider";
import { MemoRow } from "@/components/app/memo-row";
import { PageTitle, StatusText } from "@/components/app/page-title";
import { ToggleChip } from "@/components/app/toggle-chip";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useScreenData } from "@/hooks/use-screen-data";
import { api } from "@/lib/api";
import {
  ACCEPTED_FILES,
  acceptsFile,
  fileSize,
  MAX_ATTACHMENT_BYTES,
  MEMO_STATE_LABEL,
  MEMO_STATES,
  memoPreview,
  memoState,
  newMemoId,
  type MemoState,
} from "@/lib/memos";
import type { Memo, MemoList, MemoView, Task } from "@/lib/types";

/** 一度に読む件数。サーバーの上限と同じ。古いメモは探すから引く。 */
const LIMIT = 200;

/**
 * メモ。スマホや Claude から入ったメモを新しい順に出す。画面の表記は「メモ」で、URL と内部の名前は inbox のままにする。
 * 見るものは ?view=archive、状態の絞り込みは ?state=<状態> で、リンクで開ける。
 */
export function InboxView() {
  const { showError, openEditor } = useApp();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const view: MemoView = params.get("view") === "archive" ? "archive" : "inbox";
  const stateParam = params.get("state");
  const state = MEMO_STATES.find((s) => s === stateParam) ?? null;
  const [data, setData] = useState<MemoList | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const read = useCallback(async () => {
    const list = await api.listMemos(view);
    return () => setData(list);
  }, [view]);
  const { load, changed } = useScreenData(read, showError);

  const go = (next: { view?: MemoView; state?: MemoState | null }) => {
    const query = new URLSearchParams();
    const v = next.view ?? view;
    if (v === "archive") query.set("view", "archive");
    const s = next.state === undefined ? state : next.state;
    if (v === "inbox" && s) query.set("state", s);
    router.replace(query.size ? `${pathname}?${query}` : pathname);
  };

  const openTask = (task: Task) => openEditor(task, load);

  const toTask = async (memo: Memo) => {
    setBusy(memo.id);
    try {
      const { task, created } = await api.memoToTask(memo.id);
      changed();
      setData((d) => d && { ...d, taskIds: { ...d.taskIds, [memo.id]: task.id } });
      toast(created ? "ToDoにしました。メモは残ります" : "このメモからは、もう ToDo を作ってあります", {
        action: { label: "開く", onClick: () => openTask(task) },
      });
    } catch (e) {
      showError(e);
    } finally {
      setBusy(null);
    }
  };

  const added = (memo: Memo) => {
    if (view !== "inbox") return;
    changed();
    setData((d) => d && { ...d, memos: [memo, ...d.memos.filter((m) => m.id !== memo.id)] });
  };

  const memos = data?.memos.filter((m) => !state || memoState(m) === state) ?? null;
  // 状態の絞り込みは、転送の状態を持つメモがあるときだけ出す。無いときに並べても選ぶものがない。
  const showStates = view === "inbox" && (state !== null || !!data?.memos.some((m) => m.deliveries.length > 0));

  return (
    <section aria-labelledby="inbox-title">
      <PageTitle>
        <span id="inbox-title">メモ</span>
      </PageTitle>

      <MemoComposer onAdded={added} />

      <div role="group" aria-label="見るメモ" className="flex flex-wrap gap-2 pb-2">
        <ToggleChip pressed={view === "inbox"} onClick={() => go({ view: "inbox", state: null })}>
          メモ
        </ToggleChip>
        <ToggleChip pressed={view === "archive"} onClick={() => go({ view: "archive", state: null })}>
          アーカイブ
        </ToggleChip>
      </div>
      {showStates && (
        <div role="group" aria-label="状態で絞り込む" className="flex flex-wrap gap-2 pb-2">
          <ToggleChip pressed={state === null} onClick={() => go({ state: null })}>
            すべて
          </ToggleChip>
          {MEMO_STATES.map((s) => (
            <ToggleChip key={s} pressed={state === s} onClick={() => go({ state: s })}>
              {MEMO_STATE_LABEL[s]}
            </ToggleChip>
          ))}
        </div>
      )}

      <ul aria-label={view === "inbox" ? "メモ" : "アーカイブしたメモ"}>
        {memos?.map((memo) => (
          <MemoRow
            key={memo.id}
            memo={memo}
            taskId={data?.taskIds[memo.id]}
            mediaCount={data?.mediaCounts[memo.id]}
            bookmarkCount={data?.bookmarkCounts[memo.id]}
            onChanged={load}
            trailing={
              !data?.taskIds[memo.id] && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="shrink-0 text-muted-foreground"
                  disabled={busy === memo.id}
                  aria-label={`「${memoPreview(memo)}」を ToDo にする`}
                  title="ToDoにする"
                  onClick={() => toTask(memo)}
                >
                  <ListTodo aria-hidden className="size-5" />
                </Button>
              )
            }
          />
        ))}
      </ul>
      <StatusText>
        {memos === null
          ? "読み込み中…"
          : memos.length === 0
            ? state
              ? "この状態のメモはありません。"
              : view === "inbox"
                ? "メモはありません。思いついたことは上に書いてください。"
                : "アーカイブしたメモはありません。"
            : data && data.memos.length >= LIMIT
              ? `新しい${LIMIT}件を出しています。古いメモは「探す」から探せます。`
              : null}
      </StatusText>
    </section>
  );
}

/**
 * メモを書く欄。添付を選んだら、先に添付を送ってから同じ id でメモを作る。
 * 送れなかったときは本文も添付も欄に残し、同じ id のまま送り直す（サーバーは同じ1件として扱う）。
 */
function MemoComposer({ onAdded }: { onAdded: (memo: Memo) => void }) {
  const { showError } = useApp();
  const [body, setBody] = useState("");
  const [files, setFiles] = useState<{ id: string; file: File }[]>([]);
  const [memoId, setMemoId] = useState<string | null>(null);
  const [sent, setSent] = useState<ReadonlySet<string>>(new Set());
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);

  const pick = (list: FileList | null) => {
    if (!list) return;
    const chosen = Array.from(list);
    const refused = chosen.filter((f) => !acceptsFile(f) || f.size > MAX_ATTACHMENT_BYTES);
    setProblem(
      refused.length
        ? `${refused.map((f) => `「${f.name}」`).join("")}は付けられません。画像・PDF・MP4 の動画を、1つ25MBまで付けられます。`
        : null,
    );
    setFiles((now) => [...now, ...chosen.filter((f) => !refused.includes(f)).map((file) => ({ id: newMemoId(), file }))]);
    if (picker.current) picker.current.value = "";
  };

  const submit = async (event?: FormEvent) => {
    event?.preventDefault();
    if (saving || (!body.trim() && files.length === 0)) return;
    const id = memoId ?? newMemoId();
    setMemoId(id);
    setSaving(true);
    try {
      for (const { id: attachmentId, file } of files) {
        if (sent.has(attachmentId)) continue;
        await api.uploadAttachment(id, attachmentId, file);
        setSent((s) => new Set(s).add(attachmentId));
      }
      const { memo } = await api.createMemo(id, body);
      setBody("");
      setFiles([]);
      setSent(new Set());
      setMemoId(null);
      setProblem(null);
      onAdded(memo);
      toast("メモを保存しました");
    } catch (e) {
      showError(e);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} autoComplete="off" className="my-3 grid gap-2">
      <Label htmlFor="memo-input" className="sr-only">
        メモを書く
      </Label>
      <Textarea
        id="memo-input"
        value={body}
        onChange={(e) => setBody(e.target.value)}
        onKeyDown={(e) => {
          // 改行は Enter、保存は Ctrl か ⌘ と Enter。
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void submit();
        }}
        placeholder="思いついたこと、残しておきたいこと"
        rows={2}
        aria-describedby={problem ? "memo-problem" : undefined}
      />
      {files.length > 0 && (
        <ul aria-label="付ける添付" className="flex flex-wrap gap-2">
          {files.map(({ id, file }) => (
            <li key={id} className="inline-flex items-center rounded-full border border-border bg-card pl-3 text-sm">
              <span className="max-w-48 truncate">
                {file.name}（{fileSize(file.size)}）
              </span>
              <button
                type="button"
                disabled={saving}
                onClick={() => setFiles((now) => now.filter((f) => f.id !== id))}
                aria-label={`「${file.name}」を付けるのをやめる`}
                className="grid size-tap place-items-center rounded-full text-muted-foreground hover:text-foreground"
              >
                <X aria-hidden className="size-4" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {problem && (
        <p id="memo-problem" role="alert" className="text-sm text-destructive">
          {problem}
        </p>
      )}
      <div className="flex items-center justify-between gap-2">
        <input
          ref={picker}
          id="memo-files"
          type="file"
          accept={ACCEPTED_FILES}
          multiple
          className="sr-only"
          tabIndex={-1}
          onChange={(e) => pick(e.target.files)}
        />
        <Button type="button" variant="ghost" className="text-muted-foreground" disabled={saving} onClick={() => picker.current?.click()}>
          <Paperclip aria-hidden />
          添付する
        </Button>
        <Button type="submit" disabled={saving || (!body.trim() && files.length === 0)}>
          保存する
        </Button>
      </div>
    </form>
  );
}
