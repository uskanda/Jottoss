import { createMcpHandler } from "@modelcontextprotocol/server";
import { Hono, type Context, type Next } from "hono";
import { accessAuth, FEED_PATH, type AccessKeys } from "./auth";
import { readDateWord } from "./domain/dateword";
import { isTaskStatus, type Operator, type TaskFields } from "./domain/task";
import { parseRecurrence, planSchedule, type RecurrenceInput, type Schedule } from "./domain/recurrence";
import { tokyoDate } from "./domain/time";
import { isReviewAction } from "./domain/review";
import { createProject, getProject, isProjectStatus, listProjects, updateProject, type ProjectChange } from "./projects";
import { listTags, parseTags, TAGS_ERROR } from "./tags";
import { eventIdFor, syncAll, syncTask, type Calendar } from "./calendar";
import { mcpServer, type CallApi } from "./mcp";
import { suggestForNewTask, type Suggester } from "./suggest";
import { reviewPending, sortTask, weeklyReview } from "./review";
import { subscribe, unsubscribe, type Subscription } from "./notify";
import { libraryRoutes } from "./library-routes";
import { listBookmarks, listMedia } from "./library";
import { memoRoutes } from "./memo-routes";
import { forwarderFromEnv, runForwarding, type Forwarder } from "./forwarding";
import { createWebMemo, editWebMemo, getMemo, listMemos } from "./memos";
import { newId } from "./domain/id";
import { isActor, listEvents, MAX_EVENTS, MAX_WEEKS, weeklyStats, type EventFilter } from "./history";
import { backupNotice, exportAll, listBackups, readBackup, runBackup } from "./export";
import { fxTwitter, type PostSource } from "./xpost";
import { vapidPublicKey } from "./webpush";
import {
  countTasks,
  countUpcoming,
  createTask,
  deleteTask,
  dismissDateSuggestion,
  earliestDate,
  findNextTask,
  findTaskFromMemo,
  getTask,
  listTasks,
  resolveSuggestion,
  skipOccurrence,
  suggestTags,
  unskipOccurrence,
  updateTask,
  type ListFilter,
  type TaskChange,
} from "./tasks";

export type Deps = {
  now: () => Date;
  random: () => number;
  /** テストで Access の公開鍵を差し替える。省くと Access から取る。 */
  accessKeys?: AccessKeys;
  /** 投入したタスクにタグを提案するもの。null なら提案しない。 */
  suggester: (env: Env) => Suggester | null;
  /** ハード期限を書き込むカレンダー。null なら同期しない。 */
  calendar: (env: Env) => Calendar | null;
  /** X のポストを読む手段。テストで差し替える。省くと FxTwitter に問い合わせる。 */
  xSource?: PostSource;
  /** メモの転送。null なら転送しない。省くと環境変数 FORWARDING を読む。 */
  forwarder?: (env: Env) => Forwarder | null;
};

export function createApp(deps: Deps) {
  const app = new Hono<{ Bindings: Env }>();
  // 画面は JSON でない応答をログイン切れと見なす。失敗も JSON で返し、ログインし直しを求めないようにする。
  app.notFound((c) => c.json({ error: "そのような API は無い" }, 404));
  app.onError((err, c) => {
    console.error(err);
    return c.json({ error: "サーバーで処理に失敗した。少し待ってから、もう一度試す" }, 500);
  });
  app.use("/api/*", accessAuth(deps.accessKeys));
  app.use("/mcp", accessAuth(deps.accessKeys));

  // メモを書き換える要求の後、応答を返してから転送する。届かなかった分は Cron が拾う。
  const forwarderFor = deps.forwarder ?? ((env: Env) => forwarderFromEnv(env));
  const forwardAfter = async (c: Context<{ Bindings: Env }>, next: Next) => {
    await next();
    if (c.req.method === "GET" || c.res.status >= 400) return;
    const forwarder = forwarderFor(c.env);
    if (forwarder) c.executionCtx.waitUntil(runForwarding({ db: c.env.DB, files: c.env.FILES }, forwarder, deps.now().getTime()));
  };
  // "/api/memos/*" は "/api/memos" にも合う。
  app.use("/api/memos/*", forwardAfter);
  app.use("/api/sync", forwardAfter);
  app.use("/api/attachments/*", forwardAfter);
  app.use("/api/tasks/:id/memo", forwardAfter);

  /** タスクを書き換えた後、応答を返してからカレンダーに反映する。 */
  const syncLater = (c: Context<{ Bindings: Env }>, taskId: string) => {
    const calendar = deps.calendar(c.env);
    if (calendar) c.executionCtx.waitUntil(syncTask(c.env.DB, calendar, taskId, deps.now()));
  };

  /** タスクを消す前に、置いた予定を Google から消す。消せないままタスクを消すと、予定が残り続ける。失敗したら false。 */
  const removeEvent = async (env: Env, taskId: string): Promise<boolean> => {
    const calendar = deps.calendar(env);
    const linked = await env.DB.prepare("SELECT 1 FROM calendar_link WHERE task_id = ?").bind(taskId).first();
    if (!calendar || !linked) return true;
    try {
      await calendar.remove(eventIdFor(taskId));
      // 書いた記録も消す。この後タスクを消せずに残ったら、次の同期で予定を書き直せる。
      await env.DB.prepare("DELETE FROM calendar_link WHERE task_id = ?").bind(taskId).run();
      return true;
    } catch (error) {
      console.error(`カレンダーの予定を消せなかった: ${taskId}`, error);
      return false;
    }
  };

  app.post("/api/tasks", async (c) => {
    const now = deps.now();
    const parsed = parseNewTask(await readJson(c.req.raw), tokyoDate(now));
    if (typeof parsed === "string") return c.json({ error: parsed }, 400);
    // 端末が id を決めて送ったものは、送り直しても同じ1件を返す。
    const sent = parsed.id ? await getTask(c.env.DB, parsed.id) : null;
    if (sent) return c.json({ task: sent });
    if (await missingProject(c.env.DB, parsed.fields.project_id, now)) return c.json({ error: NO_PROJECT }, 400);
    const schedule = planSchedule(NO_SCHEDULE, { ...parsed.fields, recurrence: parsed.recurrence, show_from: parsed.show_from }, tokyoDate(now));
    if (typeof schedule === "string") return c.json({ error: schedule }, 400);
    const task = await createTask(c.env.DB, parsed.fields, schedule, parsed.tags, now, parsed.id, null, operator(c));
    // 本人がタグを付けて入れたものは、整理が済んでいるので提案しない。
    const suggester = parsed.tags.length === 0 ? deps.suggester(c.env) : null;
    if (suggester) c.executionCtx.waitUntil(suggestForNewTask(c.env.DB, suggester, task, now));
    if (task.hard_due) syncLater(c, task.id);
    return c.json({ task }, 201);
  });

  // 今やるを、外のジョブ（dashboard など）が読むための一覧。読むだけで、メモやタグのような中身は出さない。
  // 条件と順は、何も指定しない GET /api/tasks と同じにする。
  app.get(FEED_PATH, async (c) => {
    const now = deps.now();
    const tasks = await listTasks(c.env.DB, parseListFilter({}) as ListFilter, now);
    // url は、画面でそのタスクを直接開くリンク（web/src/features/home.tsx の ?task=）。
    const { origin } = new URL(c.req.url);
    const items = tasks.map(({ id, title, hard_due, soft_target }) => ({ id, title, hard_due, soft_target, url: `${origin}/?task=${id}` }));
    c.header("Cache-Control", "no-store");
    return c.json({ generated_at: now.toISOString(), items });
  });

  app.get("/api/tasks", async (c) => {
    const filter = parseListFilter(c.req.query());
    if (typeof filter === "string") return c.json({ error: filter }, 400);
    if (filter.project !== "none" && (await missingProject(c.env.DB, filter.project, deps.now()))) return c.json({ error: NO_PROJECT }, 400);
    const [tasks, dormant_count, upcoming_count] = await Promise.all([
      listTasks(c.env.DB, filter, deps.now()),
      countTasks(c.env.DB, "dormant"),
      countUpcoming(c.env.DB, deps.now()),
    ]);
    return c.json({ tasks, dormant_count, upcoming_count });
  });

  app.get("/api/tasks/:id", async (c) => {
    const task = await getTask(c.env.DB, c.req.param("id"));
    return task ? c.json({ task }) : c.json({ error: NO_TASK }, 404);
  });

  app.patch("/api/tasks/:id", async (c) => {
    const now = deps.now();
    const change = parseTaskChange(await readJson(c.req.raw), tokyoDate(now));
    if (typeof change === "string") return c.json({ error: change }, 400);
    const task = await getTask(c.env.DB, c.req.param("id"));
    if (!task) return c.json({ error: NO_TASK }, 404);
    if (await missingProject(c.env.DB, change.fields.project_id, now)) return c.json({ error: NO_PROJECT }, 400);
    const { recurrence, show_from, ...rest } = change;
    const { hard_due, soft_target } = change.fields;
    if (recurrence !== undefined || hard_due !== undefined || soft_target !== undefined || show_from !== undefined) {
      const schedule = planSchedule(task, { hard_due, soft_target, recurrence, show_from }, await earliestDate(c.env.DB, task, now));
      if (typeof schedule === "string") return c.json({ error: schedule }, 400);
      rest.schedule = schedule;
    }
    // 完了を取り消すと、触っていない次の回は消える。その予定を先に消す。
    if (task.status === "done" && change.status === "active" && task.recurrence) {
      const next = await findNextTask(c.env.DB, task);
      if (next?.untouched && !(await removeEvent(c.env, next.id))) return c.json({ error: CALENDAR_FAILED }, 502);
    }
    const updated = await updateTask(c.env.DB, task, rest, "user", now, operator(c));
    if (!updated) return c.json({ error: `${task.status} から ${change.status} へは変えられない` }, 409);
    syncLater(c, task.id);
    if (updated.next?.hard_due) syncLater(c, updated.next.id);
    return c.json(updated);
  });

  // タイトルの日付の語から読んだ候補を、本人が付けるか断る。付けると、その日付が期限か目安に入る。
  for (const action of ["accept", "dismiss"] as const) {
    app.post(`/api/tasks/:id/date-suggestion/${action}`, async (c) => {
      const task = await getTask(c.env.DB, c.req.param("id"));
      if (!task) return c.json({ error: NO_TASK }, 404);
      const suggestion = task.date_suggestion;
      if (!suggestion) return c.json({ error: "このタスクに日付の候補は無い" }, 404);
      if (action === "dismiss") return c.json({ task: await dismissDateSuggestion(c.env.DB, task) });
      const now = deps.now();
      const dates = { [suggestion.field]: suggestion.date };
      const schedule = planSchedule(task, dates, await earliestDate(c.env.DB, task, now));
      if (typeof schedule === "string") return c.json({ error: schedule }, 400);
      const updated = await updateTask(c.env.DB, task, { fields: dates, schedule }, "user", now, operator(c));
      syncLater(c, task.id);
      return c.json({ task: updated!.task });
    });
  }

  // 繰り返しの「この回を飛ばす」。完了の記録は作らず、日付を次の回へ進める。undo が true なら、直前に飛ばしたのを戻す。
  app.post("/api/tasks/:id/skip", async (c) => {
    const { undo } = await readJson(c.req.raw);
    if (undo !== undefined && typeof undo !== "boolean") return c.json({ error: "undo は true か false にする" }, 400);
    const task = await getTask(c.env.DB, c.req.param("id"));
    if (!task) return c.json({ error: NO_TASK }, 404);
    if (!task.recurrence) return c.json({ error: "繰り返しのタスクではないので、飛ばせない" }, 409);
    if (task.status === "done" || task.status === "dropped") return c.json({ error: `${task.status} のタスクは飛ばせない。先に今やるに戻す` }, 409);
    const now = deps.now();
    const moved = undo ? await unskipOccurrence(c.env.DB, task, now, operator(c)) : await skipOccurrence(c.env.DB, task, now, operator(c));
    if (!moved) {
      const error = undo ? "飛ばした後に変わっているので、元に戻せない" : "これが最後の回なので、飛ばせない。完了にするか、捨てる";
      return c.json({ error }, 409);
    }
    syncLater(c, task.id);
    return c.json({ task: moved });
  });

  // 提案は外のエージェントや LLM が送る。承認待ちの提案を、渡した集合に置き換える。
  app.post("/api/tasks/:id/suggestions", async (c) => {
    const tags = parseTags((await readJson(c.req.raw)).tags);
    if (!tags) return c.json({ error: TAGS_ERROR }, 400);
    const task = await getTask(c.env.DB, c.req.param("id"));
    if (!task) return c.json({ error: NO_TASK }, 404);
    return c.json({ task: await suggestTags(c.env.DB, task, tags, deps.now()) });
  });

  for (const action of ["accept", "dismiss"] as const) {
    app.post(`/api/tasks/:id/suggestions/${action}`, async (c) => {
      const { tag } = await readJson(c.req.raw);
      if (typeof tag !== "string") return c.json({ error: "tag は提案の名前で指定する" }, 400);
      const task = await getTask(c.env.DB, c.req.param("id"));
      if (!task) return c.json({ error: NO_TASK }, 404);
      const resolved = await resolveSuggestion(c.env.DB, task, tag.trim(), action, deps.now());
      if (!resolved) return c.json({ error: `「${tag}」という提案は無い` }, 404);
      return c.json({ task: resolved });
    });
  }

  app.post("/api/projects", async (c) => {
    const change = parseProjectChange(await readJson(c.req.raw));
    if (typeof change === "string") return c.json({ error: change }, 400);
    if (change.fields.name === undefined) return c.json({ error: "name は空にできない" }, 400);
    if (change.fields.status !== undefined) return c.json({ error: "status は作った後に変える" }, 400);
    const project = await createProject(c.env.DB, change.fields.name, change.fields.memo ?? null, change.tags ?? [], deps.now());
    return c.json({ project }, 201);
  });

  app.get("/api/projects", async (c) => {
    const status = c.req.query("status") ?? "active";
    if (status !== "all" && !isProjectStatus(status)) return c.json({ error: `status が不正である: ${status}` }, 400);
    return c.json({ projects: await listProjects(c.env.DB, status === "all" ? null : status, deps.now()) });
  });

  app.patch("/api/projects/:id", async (c) => {
    const change = parseProjectChange(await readJson(c.req.raw));
    if (typeof change === "string") return c.json({ error: change }, 400);
    if (Object.keys(change.fields).length === 0 && !change.tags) return c.json({ error: "変更する項目が無い" }, 400);
    if (!(await getProject(c.env.DB, c.req.param("id"), deps.now()))) return c.json({ error: "プロジェクトが見つからない" }, 404);
    return c.json({ project: await updateProject(c.env.DB, c.req.param("id"), change, deps.now()) });
  });

  // 種類を省くと、今までどおりタスク・プロジェクト・メモのタグを返す。メディアとブックマークのタグは kind で引く。
  app.get("/api/tags", async (c) => {
    const kind = c.req.query("kind");
    if (kind !== undefined && kind !== "media" && kind !== "bookmark") return c.json({ error: "kind は media か bookmark にする" }, 400);
    return c.json({ tags: await listTags(c.env.DB, kind) });
  });

  // 今週見直すものがあるか。GET /api/review と違い、対象を選ばない。端末の「今やる」が帯を出すかを決めるのに使う。
  app.get("/api/review/pending", async (c) => c.json({ pending: await reviewPending(c.env.DB, deps.now()) }));

  // バックアップが止まっていれば、レビューの画面で知らせる。本人が週に1度は開く画面なので、ここに載せる。
  app.get("/api/review", async (c) => {
    const [review, backup] = await Promise.all([
      weeklyReview(c.env.DB, deps.now(), deps.random, operator(c)),
      backupNotice(c.env.FILES, deps.now()),
    ]);
    return c.json({ ...review, backup });
  });

  app.post("/api/review/:id", async (c) => {
    const { action } = await readJson(c.req.raw);
    if (!isReviewAction(action)) return c.json({ error: "action は keep / someday / drop のどれかにする" }, 400);
    const task = await getTask(c.env.DB, c.req.param("id"));
    if (!task) return c.json({ error: NO_TASK }, 404);
    const sorted = await sortTask(c.env.DB, task, action, deps.now(), operator(c));
    if (!sorted) return c.json({ error: `${task.status} のタスクは仕分けられない` }, 409);
    syncLater(c, task.id);
    return c.json(sorted);
  });

  // メモ（Inbox）。端末の同期、添付、Web と Claude のメモの API、X のポストの読み取り。
  app.route("/api", memoRoutes({ now: () => deps.now().getTime(), xSource: deps.xSource ?? fxTwitter() }));

  // メディア（画像と動画）とブックマーク（Web ページ）。取り込みのプログラムが作り、Web が一覧で見せる。
  app.route("/api", libraryRoutes({ now: () => deps.now().getTime() }));

  // 「ToDoにする」。メモから元のメモの id を持つタスクを作る。メモは残す。
  // 同じメモから2回呼んでも、最初に作ったタスクを返す。
  // 端末は id（ULID）を決めて送れる。archive が true ならメモをアーカイブする（作り直しでも同じ）。
  app.post("/api/memos/:id/task", async (c) => {
    const memo = await getMemo(c.env.DB, c.req.param("id"));
    if (!memo || memo.deletedAt != null) return c.json({ error: "メモがない" }, 404);
    const body = await readJson(c.req.raw);
    if (body.title !== undefined && typeof body.title !== "string") return c.json({ error: "title は文字列で指定する" }, 400);
    if (body.id !== undefined && (typeof body.id !== "string" || !ULID.test(body.id))) return c.json({ error: "id は ULID で指定する" }, 400);
    if (body.archive !== undefined && typeof body.archive !== "boolean") return c.json({ error: "archive は true か false にする" }, 400);
    const archive = async () => {
      if (body.archive === true && memo.archivedAt == null) {
        await editWebMemo({ db: c.env.DB, files: c.env.FILES }, memo.id, { archived: true }, deps.now().getTime());
      }
    };
    const made = await findTaskFromMemo(c.env.DB, memo.id);
    if (made) {
      await archive();
      return c.json({ task: made, created: false });
    }
    const text = memo.body.trim();
    const title = (typeof body.title === "string" ? body.title.trim() : "") || firstLine(text);
    if (!title) return c.json({ error: "本文の無いメモは、title を指定する" }, 400);
    const fields = { title, memo: text === title || text === "" ? null : text, project_id: null };
    const now = deps.now();
    const task = await createTask(c.env.DB, fields, NO_SCHEDULE, [], now, typeof body.id === "string" ? body.id : undefined, memo.id, operator(c));
    await archive();
    const suggester = deps.suggester(c.env);
    if (suggester) c.executionCtx.waitUntil(suggestForNewTask(c.env.DB, suggester, task, now));
    return c.json({ task, created: true }, 201);
  });

  // 「メモに戻す」。「ToDoにする」の逆で、タスクを消してタイトルだけをメモに残す。画面は先に本人に確かめる。
  // メモから作ったタスクで元のメモが残っていれば、そのメモに戻す（新しいメモは作らない）。アーカイブしてあれば外す。
  app.post("/api/tasks/:id/memo", async (c) => {
    const task = await getTask(c.env.DB, c.req.param("id"));
    if (!task) return c.json({ error: "タスクがない" }, 404);
    const source = task.source_memo_id ? await getMemo(c.env.DB, task.source_memo_id) : null;
    const original = source && source.deletedAt == null ? source : null;
    if (!(await removeEvent(c.env, task.id))) return c.json({ error: CALENDAR_FAILED }, 502);
    const now = deps.now();
    let memo = original;
    // 端末は「ToDoにする」でメモをアーカイブするので、戻すときはアーカイブを外して一覧に戻す。
    if (memo?.archivedAt != null) {
      const restored = await editWebMemo({ db: c.env.DB, files: c.env.FILES }, memo.id, { archived: false }, now.getTime());
      if ("memo" in restored) memo = restored.memo;
    }
    if (!memo) {
      const made = await createWebMemo({ db: c.env.DB, files: c.env.FILES }, { id: newId(now), body: task.title, sourceApp: null, tags: [] }, now.getTime());
      if ("error" in made) return c.json({ error: made.error }, made.status);
      memo = made.memo;
    }
    await deleteTask(c.env.DB, task.id);
    return c.json({ memo, created: original === null }, original ? 200 : 201);
  });

  // メモ、タスク、メディア、ブックマークを1つの語で探す。タスクはタイトル、メモは本文の部分一致で、状態に関係なく返す。
  // メディアとブックマークは、タイトル・補足文・要約文・URL の部分一致で、新しい50件までを返す。
  app.get("/api/search", async (c) => {
    const q = c.req.query("q")?.trim();
    if (!q) return c.json({ error: "q が要る" }, 400);
    const page = { limit: SEARCH_LIMIT, sort: "newest" as const, cursor: null, tag: null, memoId: null };
    const [tasks, memos, media, bookmarks] = await Promise.all([
      listTasks(c.env.DB, { status: null, q, project: null, tag: null, suggested: false, timing: null, latestOnly: true }, deps.now()),
      listMemos(c.env.DB, { view: "all", q, tag: null, excludeTag: null, limit: SEARCH_LIMIT }),
      listMedia(c.env.DB, { ...page, q, kind: null, sourceUrl: null }),
      listBookmarks(c.env.DB, { ...page, q, url: null }),
    ]);
    return c.json({ tasks, memos, media: media.items, bookmarks: bookmarks.items });
  });

  // 週次レビューの通知。ブラウザは公開鍵で購読を作り、その購読をここに登録する。
  app.get("/api/push/key", (c) => {
    if (!c.env.VAPID_KEY) return c.json({ error: "通知の鍵を設定していない" }, 503);
    return c.json({ key: vapidPublicKey(c.env.VAPID_KEY) });
  });

  app.post("/api/push/subscriptions", async (c) => {
    const sub = parseSubscription(await readJson(c.req.raw));
    if (!sub) return c.json({ error: "endpoint は https の URL、keys は p256dh と auth で指定する" }, 400);
    await subscribe(c.env.DB, sub, deps.now());
    return c.json({ ok: true }, 201);
  });

  app.delete("/api/push/subscriptions", async (c) => {
    const { endpoint } = await readJson(c.req.raw);
    if (typeof endpoint !== "string") return c.json({ error: "endpoint で指定する" }, 400);
    await unsubscribe(c.env.DB, endpoint);
    return c.json({ ok: true });
  });

  // 期限のあるタスクをすべてカレンダーと突き合わせる。連携を設定した直後に、それまでのタスクを載せるのに使う。
  app.post("/api/calendar/sync", async (c) => {
    const calendar = deps.calendar(c.env);
    if (!calendar) return c.json({ error: "Googleカレンダーの連携を設定していない" }, 503);
    return c.json(await syncAll(c.env.DB, calendar, deps.now()));
  });

  // 週ごとの件数。投入・完了・捨てた・寝かせに落ちた・寝かせから戻したを、行為者で分けて返す。
  app.get("/api/stats", async (c) => {
    const weeks = Number(c.req.query("weeks") ?? "8");
    if (!Number.isInteger(weeks) || weeks < 1 || weeks > MAX_WEEKS) return c.json({ error: `weeks は1から${MAX_WEEKS}の整数にする` }, 400);
    const [list, backup] = await Promise.all([weeklyStats(c.env.DB, deps.now(), weeks), backupNotice(c.env.FILES, deps.now())]);
    return c.json({ weeks: list, backup });
  });

  // 操作の記録。行為者・期間・タスクで絞り、新しい順に返す。
  app.get("/api/events", async (c) => {
    const filter = parseEventFilter(c.req.query());
    if (typeof filter === "string") return c.json({ error: filter }, 400);
    return c.json({ events: await listEvents(c.env.DB, filter) });
  });

  // 全部の書き出し。タスク・出来事・プロジェクト・タグ・メモ・メディアとブックマークの行を JSON で返す。
  app.get("/api/export", async (c) => {
    const now = deps.now();
    c.header("content-disposition", `attachment; filename="jottoss-${tokyoDate(now)}.json"`);
    return c.json(await exportAll(c.env.DB, now));
  });

  // 毎日の処理が R2 に置いたバックアップ。一覧と、その日の中身。POST は今すぐ1つ置く。
  app.get("/api/backups", async (c) => c.json({ backups: await listBackups(c.env.FILES) }));

  app.post("/api/backups", async (c) => c.json({ backup: await runBackup(c.env.DB, c.env.FILES, deps.now()) }, 201));

  app.get("/api/backups/:date", async (c) => {
    const date = parseDate(c.req.param("date"));
    const body = date ? await readBackup(c.env.FILES, date) : null;
    if (!body) return c.json({ error: "その日のバックアップは無い" }, 404);
    return new Response(body, { headers: { "content-type": "application/json" } });
  });

  // Claude などの MCP クライアントの入口（Streamable HTTP）。ツールは上の API を同じ要求の認証で呼ぶ。
  app.all("/mcp", (c) => {
    const headers: Record<string, string> = { [ACTOR_HEADER]: "claude" };
    const token = c.req.header("Cf-Access-Jwt-Assertion");
    if (token) headers["Cf-Access-Jwt-Assertion"] = token;
    const callApi: CallApi = async (method, path, body) => {
      const init: RequestInit = { method, headers: { ...headers } };
      if (body !== undefined) {
        init.headers = { ...headers, "content-type": "application/json" };
        init.body = JSON.stringify(body);
      }
      const res = await app.request(path, init, c.env, c.executionCtx);
      return { status: res.status, body: await res.json() };
    };
    return createMcpHandler(() => mcpServer(callApi)).fetch(c.req.raw);
  });

  return app;
}

// ここから下は HTTP の入力を検証してドメインの型に変える境界である。

/**
 * 操作したのが Claude かを示すヘッダー。/mcp は中で API を呼ぶときに必ず付ける。
 * MCP と CLI は同じ Service Token を使うので、トークンでは見分けない。決定は plans/claude-actor/decisions.md にある。
 */
const ACTOR_HEADER = "X-Jottoss-Actor";

function operator(c: Context): Operator {
  return c.req.header(ACTOR_HEADER) === "claude" ? "claude" : "user";
}

type Body = Record<string, unknown>;

async function readJson(req: Request): Promise<Body> {
  const body: unknown = await req.json().catch(() => null);
  return typeof body === "object" && body !== null && !Array.isArray(body) ? (body as Body) : {};
}

const NO_TASK = "タスクが見つからない";
const CALENDAR_FAILED = "Googleカレンダーの予定を消せなかった。少し待ってから、もう一度試す";

const NO_SCHEDULE: Schedule = { hard_due: null, soft_target: null, recurrence: null, occurs_on: null, show_from: null };

/** 「探す」が、メモ・メディア・ブックマークのそれぞれで返す件数。 */
const SEARCH_LIMIT = 50;

/** 本文の最初の空でない行。タスクのタイトルに使うので、長すぎる行は切る。 */
function firstLine(text: string): string {
  const line = text.split("\n").map((l) => l.trim()).find((l) => l !== "") ?? "";
  return line.length > 100 ? `${line.slice(0, 100)}…` : line;
}
const NO_PROJECT = "project_id のプロジェクトが見つからない";

/** id が指すプロジェクトが無いとき true。null と未指定は「未分類」なので false。 */
async function missingProject(db: D1Database, id: string | null | undefined, now: Date): Promise<boolean> {
  return typeof id === "string" && !(await getProject(db, id, now));
}

/**
 * 既定は、今やるに出ている active。q・project・tag・suggested のどれかがあれば状態に関係なく探す。status=all は全状態。
 * status=active も、出す日が来ていないもの（繰り返しの先の回と、出す日を決めたタスク）を含まない。upcoming=1 は、それだけを出す日の順に返す。
 */
function parseListFilter(query: Record<string, string | undefined>): ListFilter | string {
  const rest = {
    q: query.q?.trim() || null,
    project: query.project?.trim() || null,
    tag: query.tag?.trim() || null,
    suggested: query.suggested === "1",
  };
  const narrowed = rest.q !== null || rest.project !== null || rest.tag !== null || rest.suggested;
  const { status } = query;
  if (query.upcoming === "1") {
    if (status !== undefined && status !== "active") return "upcoming は status と一緒に指定できない";
    return { status: "active", ...rest, timing: "upcoming", latestOnly: false };
  }
  if (status === undefined && narrowed) return { status: null, ...rest, timing: null, latestOnly: true };
  if (status === undefined || status === "active") return { status: "active", ...rest, timing: "shown", latestOnly: false };
  if (status === "all") return { status: null, ...rest, timing: null, latestOnly: false };
  return isTaskStatus(status) ? { status, ...rest, timing: null, latestOnly: false } : `status が不正である: ${status}`;
}

function parseEventFilter(query: Record<string, string | undefined>): EventFilter | string {
  const { by, since, until, task } = query;
  if (by !== undefined && !isActor(by)) return "by は user / claude / cron のどれかにする";
  const dates = { since: since === undefined ? null : parseDate(since), until: until === undefined ? null : parseDate(until) };
  if (dates.since === undefined || dates.until === undefined) return "since と until は YYYY-MM-DD で指定する";
  const limit = Number(query.limit ?? "50");
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_EVENTS) return `limit は1から${MAX_EVENTS}の整数にする`;
  return { actor: by ?? null, since: dates.since, until: dates.until, taskId: task?.trim() || null, limit };
}

function parseProjectChange(body: Body): ProjectChange | string {
  const change: ProjectChange = { fields: {} };
  if ("name" in body) {
    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (!name) return "name は空にできない";
    change.fields.name = name;
  }
  if ("memo" in body) change.fields.memo = body.memo === null ? null : String(body.memo);
  if ("status" in body) {
    if (!isProjectStatus(body.status)) return `status が不正である: ${String(body.status)}`;
    change.fields.status = body.status;
  }
  if ("tags" in body) {
    const tags = parseTags(body.tags);
    if (!tags) return TAGS_ERROR;
    change.tags = tags;
  }
  return change;
}

/** ブラウザの PushSubscription.toJSON() の形を読む。 */
function parseSubscription(body: Body): Subscription | null {
  const { endpoint, keys } = body;
  if (typeof endpoint !== "string" || !URL.canParse(endpoint) || new URL(endpoint).protocol !== "https:") return null;
  if (typeof keys !== "object" || keys === null) return null;
  const { p256dh, auth } = keys as Record<string, unknown>;
  if (typeof p256dh !== "string" || typeof auth !== "string") return null;
  return { endpoint, keys: { p256dh, auth } };
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * 日付を読む。読めなければ undefined。today を渡すと、「明日」「来週金曜」「12/31」「月末」のような日付の語も、
 * その日を基準に読む（src/domain/dateword.ts）。
 */
function parseDate(value: unknown, today?: string): string | null | undefined {
  if (value === null) return null;
  if (typeof value !== "string") return undefined;
  if (!DATE.test(value)) return (today !== undefined && readDateWord(value, today)) || undefined;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(value) ? value : undefined;
}

const DATE_ERROR = "YYYY-MM-DD か、明日・金曜・来週金曜・12/31・月末 のような語";

/** 本文にある項目だけを読む。不正な値があればエラーの文を返す。 */
function parseFields(body: Body, today: string): Partial<TaskFields> | string {
  const fields: Partial<TaskFields> = {};
  if ("title" in body) {
    const title = typeof body.title === "string" ? body.title.trim() : "";
    if (!title) return "title は空にできない";
    fields.title = title;
  }
  if ("memo" in body) fields.memo = body.memo === null ? null : String(body.memo);
  for (const key of ["hard_due", "soft_target"] as const) {
    if (!(key in body)) continue;
    const date = parseDate(body[key], today);
    if (date === undefined) return `${key} は ${DATE_ERROR}、または null で指定する`;
    fields[key] = date;
  }
  if ("project_id" in body) {
    if (body.project_id !== null && typeof body.project_id !== "string") return "project_id は id か null で指定する";
    fields.project_id = body.project_id;
  }
  return fields;
}

const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;

/**
 * recurrence は読んだだけの規則。省いた項目と日付は planSchedule が決める。
 * show_from は、繰り返さないタスクの今やるに出す日。
 */
type RecurrenceChange = { recurrence?: RecurrenceInput | null; show_from?: string | null };

function parseNewTask(body: Body, today: string): ({ fields: TaskFields; tags: string[]; id?: string } & RecurrenceChange) | string {
  if (body.id !== undefined && (typeof body.id !== "string" || !ULID.test(body.id))) return "id は ULID で指定する";
  const change = parseTaskChange({ ...body, status: undefined, title: body.title ?? "" }, today);
  if (typeof change === "string") return change;
  const fields = { memo: null, hard_due: null, soft_target: null, project_id: null, ...change.fields };
  return { fields: { ...fields, title: fields.title! }, tags: change.tags ?? [], id: body.id, recurrence: change.recurrence, show_from: change.show_from };
}

function parseTaskChange(body: Body, today: string): (TaskChange & RecurrenceChange) | string {
  const fields = parseFields(body, today);
  if (typeof fields === "string") return fields;
  const change: TaskChange & RecurrenceChange = { fields };
  if (body.recurrence !== undefined) {
    const recurrence = body.recurrence === null ? null : parseRecurrence(body.recurrence, parseDate);
    if (typeof recurrence === "string") return recurrence;
    change.recurrence = recurrence;
  }
  if (body.show_from !== undefined) {
    const date = parseDate(body.show_from, today);
    if (date === undefined) return `show_from は ${DATE_ERROR}、または null で指定する`;
    change.show_from = date;
  }
  if ("tags" in body) {
    const tags = parseTags(body.tags);
    if (!tags) return TAGS_ERROR;
    change.tags = tags;
  }
  if (body.status === undefined) {
    const some = Object.keys(fields).length > 0 || change.tags || change.recurrence !== undefined || change.show_from !== undefined;
    return some ? change : "変更する項目が無い";
  }
  if (!isTaskStatus(body.status)) return `status が不正である: ${String(body.status)}`;
  return { ...change, status: body.status };
}
