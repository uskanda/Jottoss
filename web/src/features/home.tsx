"use client";

import { ChevronDown } from "lucide-react";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { useApp } from "@/components/app/app-provider";
import { StatusText } from "@/components/app/page-title";
import { CheckButton, StatusBadge, TaskRow } from "@/components/app/task-row";
import { ToggleChip } from "@/components/app/toggle-chip";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useLeaving } from "@/hooks/use-leaving";
import { useScreenData } from "@/hooks/use-screen-data";
import { api, UiError } from "@/lib/api";
import { onOutboxChange, readOutbox, serverOutbox, writeOutbox } from "@/lib/outbox";
import type { NewTask, Task } from "@/lib/types";
import { newId } from "@/lib/ulid";

// タグの提案は、投入の応答の後でサーバーが作る。少し待ってから読み直し、届いていれば行を差し替える。
const SUGGESTION_CHECKS_MS = [3000, 8000];

/**
 * 今やる。絞り込みは ?project=<id> か ?project=none で、リンクで開ける。
 * ?task=<id> は、そのタスクを直すダイアログを開く。今やるに無い状態のタスクも開く。
 */
export function HomeView() {
  const { projects, loadProjects, setDormantCount, showError, outboxSent, openEditor } = useApp();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const project = params.get("project");
  const linkedTask = params.get("task");
  const [tasks, setTasks] = useState<Task[] | null>(null);
  const [upcoming, setUpcoming] = useState<Task[]>([]);
  const [pending, setPending] = useState<NewTask[]>([]);
  const outbox = useSyncExternalStore(onOutboxChange, readOutbox, serverOutbox);
  const { leaving, start, cancel, finish } = useLeaving();
  const mounted = useRef(true);

  const read = useCallback(async () => {
    const [data, later] = await Promise.all([
      api.listTasks(project ? { status: "active", project } : {}),
      api.listTasks(project ? { upcoming: "1", project } : { upcoming: "1" }),
      loadProjects(),
    ]);
    return () => {
      setUpcoming(later.tasks);
      setTasks(data.tasks);
      setDormantCount(data.dormant_count);
    };
  }, [project, loadProjects, setDormantCount]);
  const { load, changed } = useScreenData(read, showError);

  // 送信待ちを送れたら（outboxSent が増えたら）読み直す。
  useEffect(() => {
    if (outboxSent > 0) load();
  }, [load, outboxSent]);

  // リンクで指したタスクを開く。開いたら引数を消す。残すと、読み直しや戻る操作のたびに開き直す。
  // 通信やログインの都合で読めなかったときは残し、再読み込みでもう一度開けるようにする。
  const opened = useRef<string | null>(null);
  const loadRef = useRef(load);
  useEffect(() => {
    loadRef.current = load;
  }, [load]);
  useEffect(() => {
    if (!linkedTask) opened.current = null;
    if (!linkedTask || opened.current === linkedTask) return;
    opened.current = linkedTask;
    const clear = () => router.replace(project ? `${pathname}?project=${encodeURIComponent(project)}` : pathname, { scroll: false });
    // id は英数字だけである。ほかの文字を通すと、リンクでほかの API を呼べてしまう。
    if (!/^[0-9A-Za-z]{1,26}$/.test(linkedTask)) {
      clear();
      showError(new UiError("リンクのタスクが見つかりません"));
      return;
    }
    api.getTask(linkedTask).then(
      ({ task }) => {
        clear();
        openEditor(task, () => loadRef.current());
      },
      (e) => {
        if (!(e instanceof UiError && (e.offline || e.reload))) clear();
        showError(e);
      },
    );
  }, [linkedTask, project, pathname, router, openEditor, showError]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const changeTasks = (change: (list: Task[]) => Task[]) => {
    changed();
    setTasks((list) => list && change(list));
  };
  const replaceTask = (task: Task) => changeTasks((list) => list.map((t) => (t.id === task.id ? task : t)));

  const watchSuggestions = async (task: Task) => {
    if (task.tags.length > 0) return; // タグを付けて入れたものには提案が来ない
    for (const delay of SUGGESTION_CHECKS_MS) {
      await new Promise((resolve) => setTimeout(resolve, delay));
      if (!mounted.current) return;
      const latest = await api.getTask(task.id).catch(() => null);
      if (latest?.task.suggested_tags.length) {
        if (latest.task.status === "active") replaceTask(latest.task);
        return;
      }
    }
  };

  const capture = async (title: string): Promise<boolean> => {
    // プロジェクトで絞り込んでいるときは、そのプロジェクトに入れる。
    // id は端末で決める。応答を受け取れずに送り直しても、サーバーは同じ1件として扱う。
    const body: NewTask = { id: newId(), title, project_id: project && project !== "none" ? project : null };
    setPending((p) => [body, ...p]);
    try {
      const { task } = await api.createTask(body);
      changed();
      // 投入と読み直しが重なると、読み直した一覧にもう入っていることがある。
      setTasks((list) => [task, ...(list ?? []).filter((t) => t.id !== task.id)]);
      void watchSuggestions(task);
      return true;
    } catch (e) {
      if (e instanceof UiError && e.offline) {
        writeOutbox([...readOutbox(), body]);
        toast("通信できないので端末に置きました。つながったら送ります");
        return true;
      }
      showError(e);
      return false;
    } finally {
      setPending((p) => p.filter((x) => x.id !== body.id));
    }
  };

  const complete = async (task: Task) => {
    start(task.id);
    try {
      const { next } = await api.updateTask(task.id, { status: "done" });
      finish(task.id, () => {
        changeTasks((list) => list.filter((t) => t.id !== task.id));
        setUpcoming((list) => list.filter((t) => t.id !== task.id));
        if (next) load(); // 次の回が、今やるかこれから出るものに入る
      });
      const date = next?.recurrence && next[next.recurrence.date_field];
      toast(date ? `完了にしました。次は ${date} です` : task.recurrence ? "完了にしました。繰り返しはこれで終わりです" : "完了にしました", {
        action: {
          label: "元に戻す",
          onClick: () => {
            api.updateTask(task.id, { status: "active" }).then(load, showError);
          },
        },
      });
    } catch (e) {
      cancel(task.id);
      showError(e);
    }
  };

  const setProject = (id: string | null) => router.replace(id ? `${pathname}?project=${encodeURIComponent(id)}` : pathname);

  const activeProjects = projects.filter((p) => p.status === "active");
  const waiting = [...pending, ...outbox];
  const empty = tasks !== null && tasks.length === 0 && waiting.length === 0;

  return (
    <section aria-labelledby="home-title">
      <h1 id="home-title" className="sr-only">
        今やる
      </h1>
      <CaptureForm onCapture={capture} />

      {activeProjects.length > 0 && (
        <div role="group" aria-label="プロジェクトで絞り込む" className="flex flex-wrap gap-2 pb-2">
          {[{ id: null, name: "すべて" }, ...activeProjects, { id: "none", name: "未分類" }].map((choice) => (
            <ToggleChip key={choice.id ?? "all"} pressed={choice.id === project} onClick={() => setProject(choice.id)}>
              {choice.name}
            </ToggleChip>
          ))}
        </div>
      )}

      <ul aria-label="今やる">
        {waiting.map((item) => (
          <li key={item.id} className="flex min-h-tap items-center gap-1 border-b border-border text-muted-foreground">
            <span className="size-tap shrink-0" />
            <span className="px-2 py-2">
              {outbox.includes(item) && <StatusBadge>送信待ち</StatusBadge>}
              {item.title}
            </span>
          </li>
        ))}
        {tasks?.map((task) => (
          <TaskRow
            key={task.id}
            task={task}
            leaving={leaving.has(task.id)}
            onChanged={load}
            leading={<CheckButton title={task.title} disabled={leaving.has(task.id)} onClick={() => complete(task)} />}
          />
        ))}
      </ul>
      <StatusText>
        {tasks === null
          ? "読み込み中…"
          : empty
            ? project
              ? "ここに今やるものはありません。"
              : "今やるものはありません。思いついたら1行で入れてください。"
            : null}
      </StatusText>
      {upcoming.length > 0 && <Upcoming tasks={upcoming} leaving={leaving} onChanged={load} onComplete={complete} />}
    </section>
  );
}

/** まだ今やるに出ていないもの（繰り返しの先の回と、出す日を決めたタスク）。見たいときだけ開く。早めに済ませたら、ここから完了にできる。 */
function Upcoming({ tasks, leaving, onChanged, onComplete }: {
  tasks: Task[];
  leaving: ReadonlySet<string>;
  onChanged: () => void;
  onComplete: (task: Task) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mt-4">
      <Button variant="ghost" className="text-muted-foreground" aria-expanded={open} onClick={() => setOpen(!open)}>
        <ChevronDown aria-hidden className={open ? "rotate-180" : undefined} />
        これから出るもの {tasks.length}件
      </Button>
      {open && (
        <ul aria-label="これから出るもの">
          {tasks.map((task) => (
            <TaskRow
              key={task.id}
              task={task}
              leaving={leaving.has(task.id)}
              onChanged={onChanged}
              leading={<CheckButton title={task.title} disabled={leaving.has(task.id)} onClick={() => onComplete(task)} />}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

function CaptureForm({ onCapture }: { onCapture: (title: string) => Promise<boolean> }) {
  const [value, setValue] = useState("");
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const title = value.trim();
    if (!title) return;
    setValue("");
    // 入れた文字を失わない。受け付けられなかったときは入力欄に戻す。
    if (!(await onCapture(title))) setValue((now) => now || title);
  };
  return (
    <form onSubmit={submit} autoComplete="off" className="my-3 flex gap-2">
      <label htmlFor="capture-input" className="sr-only">
        タスクを1行で入れる
      </label>
      <Input
        id="capture-input"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        enterKeyHint="done"
        placeholder="思いついたことを1行で"
        maxLength={500}
        required
      />
      <Button type="submit">入れる</Button>
    </form>
  );
}
