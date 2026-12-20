import type { Api, Project } from "@jottoss/shared";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AppState as NativeAppState } from "react-native";
import { apiFor, UiError } from "@/lib/api";
import { clearConnection, loadConnection, saveConnection, type Connection } from "@/lib/connection";
import { readOutbox, writeOutbox } from "@/lib/outbox";
import { ErrorBanner, type ShownError } from "./error-banner";
import { Snackbar, type Toast } from "./snackbar";

// Web 版の AppProvider（web/src/components/app/app-provider.tsx）と同じ役目に、接続の設定を足したもの。

type AppState = {
  /** null は未設定。undefined は読み込み中。 */
  connection: Connection | null | undefined;
  connect: (connection: Connection) => Promise<void>;
  disconnect: () => Promise<void>;
  api: Api;
  /** アーカイブしたものも含む。タスクの行にプロジェクトの名前を出すため。 */
  projects: Project[];
  loadProjects: () => Promise<Project[]>;
  dormantCount: number | null;
  setDormantCount: (n: number | ((n: number) => number)) => void;
  showError: (error: unknown) => void;
  toast: (message: string, action?: Toast["action"]) => void;
  /** 送信待ちを送れたときに増える。今やるの画面が読み直しに使う。 */
  outboxSent: number;
};

const AppContext = createContext<AppState | null>(null);

export function useApp(): AppState {
  const value = useContext(AppContext);
  if (!value) throw new Error("useApp は AppProvider の中で使う");
  return value;
}

const NOT_CONNECTED: Api = new Proxy({} as Api, {
  get: () => () => Promise.reject(new UiError("接続の設定がまだです。", { reload: true })),
});

export function AppProvider({ children }: { children: ReactNode }) {
  const [connection, setConnection] = useState<Connection | null | undefined>(undefined);
  const [projects, setProjects] = useState<Project[]>([]);
  const [dormantCount, setDormantCountState] = useState<number | null>(null);
  const [error, setError] = useState<ShownError | null>(null);
  const [toastState, setToast] = useState<Toast | null>(null);
  const [outboxSent, setOutboxSent] = useState(0);
  const flushing = useRef(false);

  useEffect(() => {
    loadConnection().then(setConnection, () => setConnection(null));
  }, []);

  const api = useMemo(() => (connection ? apiFor(connection) : NOT_CONNECTED), [connection]);

  const connect = useCallback(async (next: Connection) => {
    await saveConnection(next);
    setConnection(next);
    setError(null);
  }, []);

  const disconnect = useCallback(async () => {
    await clearConnection();
    setConnection(null);
  }, []);

  const showError = useCallback((e: unknown) => {
    if (e instanceof UiError) setError({ message: e.message, settings: e.reload });
    else {
      console.error(e);
      setError({ message: "うまくいきませんでした。下に引いて読み直してください。", settings: false });
    }
  }, []);

  const toast = useCallback((message: string, action?: Toast["action"]) => setToast({ message, action, at: Date.now() }), []);

  const loadProjects = useCallback(async () => {
    const { projects } = await api.listProjects();
    setProjects(projects);
    return projects;
  }, [api]);

  const setDormantCount = useCallback((n: number | ((n: number) => number)) => {
    setDormantCountState((now) => (typeof n === "function" ? n(now ?? 0) : n));
  }, []);

  /** 送信待ちを順に送る。通信できない・入れないときは次の機会に回す。 */
  const flushOutbox = useCallback(async () => {
    if (!connection || flushing.current) return;
    flushing.current = true;
    let sent = 0;
    try {
      for (let items = readOutbox(); items[0]; items = readOutbox()) {
        try {
          await api.createTask(items[0]);
          sent++;
        } catch (e) {
          if (e instanceof UiError && (e.offline || e.reload)) break;
          showError(e); // 送っても受け付けられないものは、待たせ続けない
        }
        writeOutbox(readOutbox().slice(1));
      }
    } finally {
      flushing.current = false;
    }
    if (sent > 0) {
      toast(`送信待ちの${sent}件を入れました`);
      setOutboxSent((n) => n + sent);
    }
  }, [api, connection, showError, toast]);

  // 開いたときと、アプリに戻ってきたときに送る。
  useEffect(() => {
    void flushOutbox();
    const sub = NativeAppState.addEventListener("change", (state) => state === "active" && void flushOutbox());
    return () => sub.remove();
  }, [flushOutbox]);

  const value = useMemo<AppState>(
    () => ({ connection, connect, disconnect, api, projects, loadProjects, dormantCount, setDormantCount, showError, toast, outboxSent }),
    [connection, connect, disconnect, api, projects, loadProjects, dormantCount, setDormantCount, showError, toast, outboxSent],
  );

  return (
    <AppContext value={value}>
      {children}
      <ErrorBanner error={error} onClose={() => setError(null)} />
      <Snackbar toast={toastState} onDone={() => setToast(null)} />
    </AppContext>
  );
}
