// jt stats と jt log の表示。API の応答を、端末に出す行にする。

const ACTORS = ["user", "claude", "cron"] as const;
type Actor = (typeof ACTORS)[number];
const ACTOR_LABEL: Record<Actor, string> = { user: "本人", claude: "Claude", cron: "毎日の処理" };

const COUNTERS = [
  ["added", "投入"],
  ["done", "完了"],
  ["dropped", "捨てた"],
  ["dormant", "寝かせへ"],
  ["revived", "寝かせから"],
] as const;
type Counter = (typeof COUNTERS)[number][0];

export type WeekStats = { week: string; start: string } & Record<Counter, Record<Actor, number>>;

export type BackupStatus = { latest: string | null; stale: boolean };

/** バックアップが止まっているときの知らせ。止まっていなければ何も出さない。 */
export function backupWarning(backup: BackupStatus | undefined): string[] {
  if (!backup?.stale) return [];
  const since = backup.latest ? `最新は ${backup.latest} です` : "まだ1つもありません";
  return ["", `注意: 毎日のバックアップが止まっています（${since}）。jt backup now で今すぐ置けます。`];
}

/** 週ごとに、合計の行と、件数のある行為者の行を出す。 */
export function statsLines(weeks: WeekStats[]): string[] {
  return weeks.flatMap((week) => {
    const head = `${week.week}（${week.start}〜）`;
    const cells = (count: (c: Counter) => number, all: boolean) =>
      COUNTERS.filter(([key]) => all || count(key) > 0).map(([key, label]) => `${label} ${count(key)}`).join("  ");
    const total = (c: Counter) => ACTORS.reduce((n, a) => n + week[c][a], 0);
    if (COUNTERS.every(([key]) => total(key) === 0)) return [`${head}  動きなし`];
    const by = ACTORS.filter((a) => COUNTERS.some(([key]) => week[key][a] > 0));
    // 本人だけの週は、内訳が合計と同じなので出さない。
    const detail = by.length === 1 && by[0] === "user" ? [] : by.map((a) => `    ${ACTOR_LABEL[a]}: ${cells((c) => week[c][a], false)}`);
    return [`${head}  ${cells(total, true)}`, ...detail];
  });
}

export type LoggedEvent = {
  task_id: string;
  title: string;
  kind: string;
  from_status: string | null;
  to_status: string | null;
  actor: Actor;
  changes: Record<string, { from: unknown; to: unknown }> | null;
  at: string;
};

const STATUS: Record<string, string> = { active: "今やる", dormant: "寝かせ", someday: "いつか", done: "完了", dropped: "捨てた" };
const FIELD: Record<string, string> = {
  title: "タイトル",
  memo: "メモ欄",
  hard_due: "期限",
  soft_target: "目安",
  project_id: "プロジェクト",
  tags: "タグ",
  recurrence: "繰り返し",
  show_from: "出す日",
};

function shown(value: unknown): string {
  if (value === null || value === undefined || value === "") return "なし";
  if (Array.isArray(value)) return value.length > 0 ? value.map((v) => `#${v}`).join(" ") : "なし";
  const text = typeof value === "string" ? value.replace(/\s+/g, " ") : JSON.stringify(value);
  return text.length > 40 ? `${text.slice(0, 40)}…` : text;
}

function what(e: LoggedEvent): string {
  if (e.kind === "created") return "投入";
  if (e.kind === "presented") return "レビューに出した";
  if (e.kind === "status_changed") return `${STATUS[e.from_status ?? ""] ?? e.from_status} → ${STATUS[e.to_status ?? ""] ?? e.to_status}`;
  // 飛ばすと日付がまとめて動く。回の日付の前後だけを出す。
  for (const [key, label] of [["skipped", "この回を飛ばした"], ["unskipped", "飛ばしたのを戻した"]] as const) {
    const moved = e.changes?.[key];
    if (moved) return `${label}（${shown(moved.from)} → ${shown(moved.to)}）`;
  }
  const changes = Object.entries(e.changes ?? {}).map(([key, { from, to }]) => `${FIELD[key] ?? key}: ${shown(from)} → ${shown(to)}`);
  return changes.length > 0 ? `編集（${changes.join("、")}）` : "編集";
}

/** 1つの出来事を1行にする。日時は東京の時刻。 */
export function eventLine(e: LoggedEvent): string {
  const at = new Date(e.at).toLocaleString("sv-SE", { timeZone: "Asia/Tokyo" }).slice(0, 16);
  return [at, ACTOR_LABEL[e.actor] ?? e.actor, e.task_id.slice(-6).toLowerCase(), e.title, what(e)].join("  ");
}
