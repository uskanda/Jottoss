"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { toast } from "sonner";
import { useForegroundRefresh } from "@/hooks/use-foreground-refresh";
import { api, UiError } from "@/lib/api";
import { readOutbox, writeOutbox } from "@/lib/outbox";
import { createReadOrder } from "@/lib/read-order";
import { registerServiceWorker } from "@/lib/service-worker";
import type { Project, Task } from "@/lib/types";
import { BookmarkViewer, type OpenBookmark } from "./bookmark-viewer";
import { ErrorBanner, type ShownError } from "./error-banner";
import { MediaViewer, type OpenMedia } from "./media-viewer";
import { MemoViewer, type OpenMemo } from "./memo-viewer";
import { TaskEditor } from "./task-editor";

type AppState = {
  /** アーカイブしたものも含む。タスクの行にプロジェクトの名前を出すため。 */
  projects: Project[];
  loadProjects: () => Promise<Project[]>;
  dormantCount: number | null;
  setDormantCount: (n: number) => void;
  showError: (error: unknown) => void;
  /** 送信待ちを送れたときに増える。今やるの画面が読み直しに使う。 */
  outboxSent: number;
  openEditor: (task: Task, onSaved: () => void) => void;
  /** メモのダイアログを開く。直したり消したりしたら onChanged を呼ぶ。 */
  openMemo: (id: string, onChanged: () => void) => void;
  /** メディアのダイアログを開く。直したり消したりしたら onChanged を呼ぶ。 */
  openMedia: (id: string, onChanged: () => void) => void;
  /** ブックマークのダイアログを開く。 */
  openBookmark: (id: string, onChanged: () => void) => void;
};

const AppContext = createContext<AppState | null>(null);

export function useApp(): AppState {
  const value = useContext(AppContext);
  if (!value) throw new Error("useApp は AppProvider の中で使う");
  return value;
}

// 以前の PWA は # で画面を切り替えていた。ホーム画面のショートカットや古い通知から来たときに読み替える。
const LEGACY_HASH: Record<string, string> = {
  "#/dormant": "/dormant",
  "#/search": "/search",
  "#/projects": "/projects",
  "#/review": "/review",
};

export function AppProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [projects, setProjects] = useState<Project[]>([]);
  const [dormantCount, setDormantCount] = useState<number | null>(null);
  const [error, setError] = useState<ShownError | null>(null);
  const [outboxSent, setOutboxSent] = useState(0);
  const [editing, setEditing] = useState<{ task: Task; onSaved: () => void } | null>(null);
  const [viewing, setViewing] = useState<OpenMemo>(null);
  const [viewingMedia, setViewingMedia] = useState<OpenMedia>(null);
  const [viewingBookmark, setViewingBookmark] = useState<OpenBookmark>(null);
  const flushing = useRef(false);
  const [projectsOrder] = useState(createReadOrder);

  const showError = useCallback((e: unknown) => {
    if (e instanceof UiError) setError({ message: e.message, reload: e.reload });
    else {
      console.error(e);
      setError({ message: "うまくいきませんでした。再読み込みしてください。", reload: true });
    }
  }, []);

  const loadProjects = useCallback(async () => {
    const turn = projectsOrder.start();
    const { projects } = await api.listProjects();
    if (turn.apply()) setProjects(projects);
    return projects;
  }, [projectsOrder]);

  /** 送信待ちを順に送り、送れた件数を返す。 */
  const sendOutbox = useCallback(async (): Promise<number> => {
    if (flushing.current) return 0;
    flushing.current = true;
    let sent = 0;
    try {
      for (let items = readOutbox(); items[0]; items = readOutbox()) {
        try {
          await api.createTask(items[0]);
          sent++;
        } catch (e) {
          if (e instanceof UiError && (e.offline || e.reload)) break; // まだ送れない。次の機会に送る
          showError(e); // 送っても受け付けられないものは、待たせ続けない
        }
        writeOutbox(readOutbox().slice(1));
      }
    } finally {
      flushing.current = false;
    }
    return sent;
  }, [showError]);

  const flushOutbox = useCallback(() => {
    sendOutbox().then((sent) => {
      if (sent === 0) return;
      toast(`送信待ちの${sent}件を入れました`);
      setOutboxSent((n) => n + sent);
    }, showError);
  }, [sendOutbox, showError]);

  useEffect(() => {
    registerServiceWorker();
    const target = LEGACY_HASH[window.location.hash];
    if (target) router.replace(target);
    flushOutbox();
    window.addEventListener("online", flushOutbox);
    return () => window.removeEventListener("online", flushOutbox);
  }, [flushOutbox, router]);

  // 今やると寝かせの画面は自分で件数を読む。ほかの画面では隅の件数だけを読み直す。
  const loadDormantCount = useCallback(() => {
    if (pathname === "/" || pathname === "/dormant") return Promise.resolve();
    return api.listTasks({ status: "dormant" }).then((d) => setDormantCount(d.dormant_count));
  }, [pathname, setDormantCount]);
  useEffect(() => {
    loadDormantCount().catch(() => {});
  }, [loadDormantCount]);
  useForegroundRefresh(loadDormantCount, () => {});

  const openEditor = useCallback((task: Task, onSaved: () => void) => setEditing({ task, onSaved }), []);
  const openMemo = useCallback((id: string, onChanged: () => void) => setViewing({ id, onChanged }), []);
  const openMedia = useCallback((id: string, onChanged: () => void) => setViewingMedia({ id, onChanged }), []);
  const openBookmark = useCallback((id: string, onChanged: () => void) => setViewingBookmark({ id, onChanged }), []);

  const value = useMemo<AppState>(
    () => ({ projects, loadProjects, dormantCount, setDormantCount, showError, outboxSent, openEditor, openMemo, openMedia, openBookmark }),
    [projects, loadProjects, dormantCount, setDormantCount, showError, outboxSent, openEditor, openMemo, openMedia, openBookmark],
  );

  return (
    <AppContext value={value}>
      <ErrorBanner error={error} onClose={() => setError(null)} />
      {children}
      <TaskEditor editing={editing} onClose={() => setEditing(null)} />
      <MemoViewer open={viewing} onClose={() => setViewing(null)} />
      <MediaViewer open={viewingMedia} onClose={() => setViewingMedia(null)} />
      <BookmarkViewer open={viewingBookmark} onClose={() => setViewingBookmark(null)} />
    </AppContext>
  );
}
