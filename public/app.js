// Jottoss の PWA。画面は5つ（今やる・寝かせ・探す・プロジェクト・レビュー）で、URL の # で切り替える。

const STATUS_LABEL = { active: "今やる", dormant: "寝かせ", someday: "いつか", done: "完了", dropped: "捨てた" };
const REVIEW_CHOICES = [
  { action: "keep", label: "続ける", result: "続けることにしました" },
  { action: "someday", label: "いつか", result: "いつかに回しました" },
  { action: "drop", label: "捨てる", result: "捨てました" },
];

const $ = (id) => document.getElementById(id);

// Service Worker の登録。使えないブラウザや登録に失敗したときは null になる。
const swRegistration =
  "serviceWorker" in navigator ? navigator.serviceWorker.register("/sw.js").catch(() => null) : Promise.resolve(null);

class UiError extends Error {
  constructor(message, { reload = false, offline = false } = {}) {
    super(message);
    this.reload = reload;
    this.offline = offline;
  }
}

// API を呼ぶ。Access のログインが切れていると JSON ではなくリダイレクトが返る。
async function api(method, path, body) {
  let res;
  try {
    res = await fetch(path, {
      method,
      headers: body === undefined ? {} : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: "manual",
    });
  } catch {
    throw new UiError("通信できませんでした。電波の良いところで、もう一度試してください。", { offline: true });
  }
  if (!(res.headers.get("content-type") || "").includes("application/json")) {
    throw new UiError("ログインが切れたようです。再読み込みしてください。", { reload: true });
  }
  const data = await res.json();
  if (!res.ok) throw new UiError(data.error || `うまくいきませんでした (${res.status})`);
  return data;
}

// 要素を組み立てる。利用者の文字は textContent で入れる。
function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key.startsWith("on")) el.addEventListener(key.slice(2), value);
    else if (key === "class") el.className = value;
    else el.setAttribute(key, value);
  }
  el.append(...children.filter((c) => c !== null && c !== undefined));
  return el;
}

function showError(error) {
  const known = error instanceof UiError;
  $("alert-text").textContent = known ? error.message : "うまくいきませんでした。再読み込みしてください。";
  $("alert-reload").hidden = known && !error.reload;
  $("alert").hidden = false;
  if (!known) console.error(error);
}

$("alert-close").addEventListener("click", () => ($("alert").hidden = true));
$("alert-reload").addEventListener("click", () => location.reload());

let toastTimer;
function toast(text, action) {
  $("toast-text").textContent = text;
  const button = $("toast-action");
  button.hidden = !action;
  button.onclick = null;
  if (action) {
    button.textContent = action.label;
    button.onclick = () => {
      $("toast").hidden = true;
      action.run();
    };
  }
  $("toast").hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($("toast").hidden = true), 5000);
}

// プロジェクトは、アーカイブしたものも含めて覚えておく。タスクの行に名前を出すためである。
let projects = [];

async function loadProjects() {
  projects = (await api("GET", "/api/projects?status=all")).projects;
}

const activeProjects = () => projects.filter((p) => p.status === "active");
const tagText = (tags) => tags.map((t) => `#${t}`).join(" ");

function meta(task) {
  const parts = [];
  const project = projects.find((p) => p.id === task.project_id);
  if (project) parts.push(project.name);
  if (task.tags.length) parts.push(tagText(task.tags));
  if (task.hard_due) parts.push(`期限 ${task.hard_due}`);
  if (task.soft_target) parts.push(`目安 ${task.soft_target}`);
  return parts.length ? h("span", { class: "meta" }, parts.join("・")) : null;
}

// タスクの行のタイトル。押すと直す画面を開く。
function titleButton(task, onSaved, badge = null) {
  return h(
    "button",
    { type: "button", class: "open", onclick: () => openEditor(task, onSaved).catch(showError) },
    badge,
    task.title,
    h("span", { class: "visually-hidden" }, " を直す"),
    meta(task),
  );
}

// 承認待ちのタグの提案。薄いチップで出し、押すと付く。無視しても害はない。
function suggestionChips(task, onChange) {
  if (!task.suggested_tags?.length) return null;
  const row = h("div", { class: "suggestions", role: "group", "aria-label": `「${task.title}」へのタグの提案` });
  const resolve = async (tag, action, buttons) => {
    for (const b of buttons) b.disabled = true;
    try {
      await api("POST", `/api/tasks/${task.id}/suggestions/${action}`, { tag });
      toast(action === "accept" ? `#${tag} を付けました` : `#${tag} の提案を消しました`);
      await onChange();
    } catch (error) {
      for (const b of buttons) b.disabled = false;
      showError(error);
    }
  };
  for (const tag of task.suggested_tags) {
    const accept = h("button", { type: "button", class: "chip", "aria-label": `#${tag} を付ける` }, `+ #${tag}`);
    const dismiss = h("button", { type: "button", class: "chip-x", "aria-label": `#${tag} の提案を消す` }, "×");
    accept.addEventListener("click", () => resolve(tag, "accept", [accept, dismiss]));
    dismiss.addEventListener("click", () => resolve(tag, "dismiss", [accept, dismiss]));
    row.append(h("span", { class: "suggestion" }, accept, dismiss));
  }
  return row;
}

function setDormantCount(n) {
  $("dormant-count").textContent = String(n);
}

// 状態を変えて、行を消す。失敗したら行を元に戻す。
async function moveTask(item, task, status) {
  item.classList.add("is-leaving");
  try {
    const data = await api("PATCH", `/api/tasks/${task.id}`, { status });
    setTimeout(() => item.remove(), 300);
    return data.task;
  } catch (error) {
    item.classList.remove("is-leaving");
    throw error;
  }
}

// --- 今やる ---

function activeItem(task) {
  const item = h("li", { class: "task" });
  const check = h("button", { type: "button", class: "check", "aria-label": `「${task.title}」を完了にする` });
  check.addEventListener("click", async () => {
    check.disabled = true;
    try {
      await moveTask(item, task, "done");
      toast("完了にしました", { label: "元に戻す", run: () => restore(task) });
    } catch (error) {
      check.disabled = false;
      showError(error);
    }
  });
  item.append(check, titleButton(task, loadHome));
  const chips = suggestionChips(task, loadHome);
  if (chips) item.append(chips);
  return item;
}

async function restore(task) {
  try {
    await api("PATCH", `/api/tasks/${task.id}`, { status: "active" });
    await loadHome();
  } catch (error) {
    showError(error);
  }
}

// 絞り込み。null はすべて、"none" は未分類、ほかはプロジェクトの id。
let homeProject = null;

function renderFilters() {
  const choices = [{ id: null, name: "すべて" }, ...activeProjects(), { id: "none", name: "未分類" }];
  const buttons = choices.map((choice) =>
    h(
      "button",
      {
        type: "button",
        "aria-pressed": String(choice.id === homeProject),
        onclick: () => {
          homeProject = choice.id;
          loadHome().catch(showError);
        },
      },
      choice.name,
    ),
  );
  $("filters").replaceChildren(...buttons);
  $("filters").hidden = activeProjects().length === 0;
}

function renderHomeStatus() {
  const empty = $("active-list").children.length === 0 && $("outbox-list").children.length === 0;
  const text = homeProject ? "ここに今やるものはありません。" : "今やるものはありません。思いついたら1行で入れてください。";
  $("home-status").textContent = empty ? text : "";
  $("home-status").hidden = !empty;
}

async function loadHome() {
  renderOutbox();
  const query = homeProject ? `?status=active&project=${encodeURIComponent(homeProject)}` : "";
  const [data] = await Promise.all([api("GET", `/api/tasks${query}`), loadProjects()]);
  renderFilters();
  $("active-list").replaceChildren(...data.tasks.map(activeItem));
  setDormantCount(data.dormant_count);
  renderHomeStatus();
}

// ULID。サーバーの src/domain/id.ts と同じ形で作る。
function newId() {
  const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
  let time = "";
  for (let t = Date.now(), i = 0; i < 10; i++, t = Math.floor(t / 32)) time = CROCKFORD[t % 32] + time;
  let rand = "";
  for (const byte of crypto.getRandomValues(new Uint8Array(16))) rand += CROCKFORD[byte % 32];
  return time + rand;
}

// 送信待ち。通信できないときに入れたタスクを端末に置き、つながったら送る。
const OUTBOX_KEY = "jottoss-outbox";

function readOutbox() {
  try {
    return JSON.parse(localStorage.getItem(OUTBOX_KEY)) ?? [];
  } catch {
    return [];
  }
}

function writeOutbox(items) {
  localStorage.setItem(OUTBOX_KEY, JSON.stringify(items));
}

function renderOutbox() {
  const items = readOutbox().map((entry) =>
    h("li", { class: "task is-pending" }, h("span", { class: "check" }), h("span", { class: "title" }, h("span", { class: "badge" }, "送信待ち"), entry.title)),
  );
  $("outbox-list").replaceChildren(...items);
}

let flushing = false;
async function flushOutbox() {
  if (flushing) return;
  flushing = true;
  let sent = 0;
  try {
    for (let items = readOutbox(); items.length > 0; items = readOutbox()) {
      try {
        await api("POST", "/api/tasks", items[0]);
        sent++;
      } catch (error) {
        if (error instanceof UiError && (error.offline || error.reload)) break; // まだ送れない。次の機会に送る
        showError(error); // 送っても受け付けられないものは、待たせ続けない
      }
      writeOutbox(readOutbox().slice(1));
    }
  } finally {
    flushing = false;
  }
  if (sent > 0) {
    toast(`送信待ちの${sent}件を入れました`);
    if (currentView().tab === "home") await loadHome();
  }
  renderOutbox();
}

window.addEventListener("online", () => flushOutbox().catch(showError));

$("capture").addEventListener("submit", async (event) => {
  event.preventDefault();
  const input = $("capture-input");
  const title = input.value.trim();
  if (!title) return;
  input.value = "";
  // プロジェクトで絞り込んでいるときは、そのプロジェクトに入れる。
  // id は端末で決める。応答を受け取れずに送り直しても、サーバーは同じ1件として扱う。
  const body = { id: newId(), title, project_id: homeProject && homeProject !== "none" ? homeProject : null };
  const pending = h("li", { class: "task is-pending" }, h("span", { class: "check" }), h("span", { class: "title" }, title));
  $("active-list").prepend(pending);
  renderHomeStatus();
  try {
    const { task } = await api("POST", "/api/tasks", body);
    const item = activeItem(task);
    pending.replaceWith(item);
    watchSuggestions(item, task);
  } catch (error) {
    pending.remove();
    if (error instanceof UiError && error.offline) {
      writeOutbox([...readOutbox(), body]);
      renderOutbox();
      toast("通信できないので端末に置きました。つながったら送ります");
    } else {
      if (!input.value) input.value = title; // 入れた文字を失わない
      showError(error);
    }
    renderHomeStatus();
  }
});

// タグの提案は、投入の応答の後でサーバーが作る。少し待ってから読み直し、届いていれば行を差し替える。
const SUGGESTION_CHECKS_MS = [3000, 8000];

async function watchSuggestions(item, task) {
  if (task.tags.length > 0) return; // タグを付けて入れたものには提案が来ない
  for (const delay of SUGGESTION_CHECKS_MS) {
    await new Promise((resolve) => setTimeout(resolve, delay));
    if (!item.isConnected) return;
    const latest = await api("GET", `/api/tasks/${task.id}`).catch(() => null);
    if (latest?.task.suggested_tags.length) {
      if (item.isConnected && latest.task.status === "active") item.replaceWith(activeItem(latest.task));
      return;
    }
  }
}

// --- 直す ---

let editing = null;
const splitTags = (text) => [...new Set(text.split(/[\s,、]+/).filter(Boolean))];

function syncTagChoices() {
  const chosen = new Set(splitTags($("edit-tags").value));
  for (const button of $("edit-tag-choices").children) {
    button.setAttribute("aria-pressed", String(chosen.has(button.dataset.tag)));
  }
}

async function openEditor(task, onSaved) {
  editing = { task, onSaved };
  $("edit-title").value = task.title;
  $("edit-memo").value = task.memo ?? "";
  $("edit-hard").value = task.hard_due ?? "";
  $("edit-soft").value = task.soft_target ?? "";
  $("edit-tags").value = task.tags.join(" ");
  // アーカイブしたプロジェクトは、今そのタスクが入っているときだけ選択肢に残す。
  const options = projects.filter((p) => p.status === "active" || p.id === task.project_id);
  $("edit-project").replaceChildren(
    h("option", { value: "" }, "未分類"),
    ...options.map((p) => h("option", { value: p.id }, p.status === "active" ? p.name : `${p.name}（アーカイブ）`)),
  );
  $("edit-project").value = task.project_id ?? "";
  $("edit-tag-choices").replaceChildren();
  $("editor-error").hidden = true;
  $("editor-save").disabled = false;
  $("editor").showModal();
  // 使っているタグは後から出す。読めなくても、手で打てば付けられる。
  const { tags } = await api("GET", "/api/tags").catch(() => ({ tags: [] }));
  if (editing?.task !== task) return;
  $("edit-tag-choices").replaceChildren(
    ...tags.map((tag) =>
      h(
        "button",
        {
          type: "button",
          "data-tag": tag.name,
          onclick: () => {
            const now = splitTags($("edit-tags").value);
            const next = now.includes(tag.name) ? now.filter((t) => t !== tag.name) : [...now, tag.name];
            $("edit-tags").value = next.join(" ");
            syncTagChoices();
          },
        },
        `#${tag.name}`,
      ),
    ),
  );
  $("edit-tag-choices").hidden = tags.length === 0;
  $("edit-tags-help").hidden = tags.length === 0;
  syncTagChoices();
}

$("edit-tags").addEventListener("input", syncTagChoices);
$("editor-cancel").addEventListener("click", () => $("editor").close());
$("editor").addEventListener("close", () => (editing = null));

$("editor-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!editing) return;
  const { task, onSaved } = editing;
  const next = {
    title: $("edit-title").value.trim(),
    memo: $("edit-memo").value.trim() || null,
    hard_due: $("edit-hard").value || null,
    soft_target: $("edit-soft").value || null,
    project_id: $("edit-project").value || null,
  };
  const change = Object.fromEntries(Object.entries(next).filter(([key, value]) => value !== task[key]));
  const tags = splitTags($("edit-tags").value);
  if (tags.join("\n") !== task.tags.join("\n")) change.tags = tags;
  if (Object.keys(change).length === 0) {
    $("editor").close();
    return;
  }
  $("editor-save").disabled = true;
  try {
    await api("PATCH", `/api/tasks/${task.id}`, change);
    $("editor").close();
    toast("直しました");
    await onSaved();
  } catch (error) {
    // 入れた内容は残し、画面の中で理由を伝える。
    $("editor-error").textContent = error instanceof UiError ? error.message : "保存できませんでした。もう一度試してください。";
    $("editor-error").hidden = false;
    $("editor-save").disabled = false;
    if (!(error instanceof UiError)) console.error(error);
  }
});

// --- 寝かせ ---

function restoreButton(item, task, onDone) {
  const button = h("button", { type: "button" }, "今やるに戻す");
  button.addEventListener("click", async () => {
    button.disabled = true;
    try {
      await moveTask(item, task, "active");
      toast(`「${task.title}」を今やるに戻しました`);
      onDone?.();
    } catch (error) {
      button.disabled = false;
      showError(error);
    }
  });
  return button;
}

async function loadDormant() {
  $("dormant-status").textContent = "読み込み中…";
  const [data] = await Promise.all([api("GET", "/api/tasks?status=dormant"), loadProjects()]);
  setDormantCount(data.dormant_count);
  const items = data.tasks.map((task) => {
    const item = h("li", { class: "task" }, titleButton(task, loadDormant));
    item.append(restoreButton(item, task, () => setDormantCount(Math.max(0, Number($("dormant-count").textContent) - 1))));
    return item;
  });
  $("dormant-list").replaceChildren(...items);
  $("dormant-status").textContent = items.length ? "" : "寝かせているものはありません。";
}

// --- 探す ---

let searchTimer;
let searchSeq = 0;

async function runSearch() {
  const q = $("search-input").value.trim();
  const seq = ++searchSeq;
  if (!q) {
    $("search-list").replaceChildren();
    $("search-status").textContent = "寝かせや完了も含めて、タイトルで探します。";
    return;
  }
  const [data] = await Promise.all([api("GET", `/api/tasks?q=${encodeURIComponent(q)}`), loadProjects()]);
  if (seq !== searchSeq) return; // 後から打った語の結果を優先する
  const items = data.tasks.map((task) => {
    const label = h("span", { class: "badge" }, STATUS_LABEL[task.status] ?? task.status);
    const item = h("li", { class: "task" }, titleButton(task, runSearch, label));
    if (task.status !== "active") item.append(restoreButton(item, task));
    const chips = suggestionChips(task, runSearch);
    if (chips) item.append(chips);
    return item;
  });
  $("search-list").replaceChildren(...items);
  $("search-status").textContent = items.length ? `${items.length}件` : `「${q}」を含むタスクはありません。`;
}

$("search").addEventListener("submit", (event) => {
  event.preventDefault();
  runSearch().catch(showError);
});
$("search-input").addEventListener("input", () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => runSearch().catch(showError), 250);
});

// --- プロジェクト ---

function projectItem(project) {
  const archived = project.status === "archived";
  const details = [`今やる ${project.active_count}件`];
  if (project.tags.length) details.push(tagText(project.tags));
  // 名前を押すと、今やるの画面をそのプロジェクトで絞り込む。
  const open = h(
    "button",
    {
      type: "button",
      class: "open",
      onclick: () => {
        homeProject = project.id;
        location.hash = "#/";
      },
    },
    archived ? h("span", { class: "badge" }, "アーカイブ") : null,
    project.name,
    h("span", { class: "visually-hidden" }, " のタスクを見る"),
    h("span", { class: "meta" }, details.join("・")),
  );
  const toggle = h("button", { type: "button" }, archived ? "戻す" : "アーカイブ");
  toggle.addEventListener("click", async () => {
    toggle.disabled = true;
    try {
      await api("PATCH", `/api/projects/${project.id}`, { status: archived ? "active" : "archived" });
      if (!archived) {
        if (homeProject === project.id) homeProject = null;
        toast(`「${project.name}」をアーカイブしました。タスクは残ります`, {
          label: "元に戻す",
          run: () =>
            api("PATCH", `/api/projects/${project.id}`, { status: "active" })
              .then(loadProjectsView)
              .catch(showError),
        });
      }
      await loadProjectsView();
    } catch (error) {
      toggle.disabled = false;
      showError(error);
    }
  });
  return h("li", { class: "task" }, open, toggle);
}

async function loadProjectsView() {
  await loadProjects();
  const shown = $("projects-all").checked ? projects : activeProjects();
  $("projects-list").replaceChildren(...shown.map(projectItem));
  $("projects-status").textContent = shown.length
    ? "名前を押すと、そのプロジェクトの今やるものを見られます。"
    : "プロジェクトはまだありません。まとまりのある用事ができたら作ってください。";
}

$("projects-all").addEventListener("change", () => loadProjectsView().catch(showError));

$("project-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const input = $("project-input");
  const name = input.value.trim();
  if (!name) return;
  input.value = "";
  try {
    await api("POST", "/api/projects", { name });
    await loadProjectsView();
  } catch (error) {
    if (!input.value) input.value = name; // 入れた文字を失わない
    showError(error);
  }
});

// --- レビュー ---

function reviewCard(task) {
  const badge = h("span", { class: "badge" }, STATUS_LABEL[task.status]);
  const card = h("li", { class: "card" }, h("p", { class: "title" }, badge, task.title, meta(task)));
  if (task.reviewed) {
    card.classList.add("is-done");
    card.append(h("p", { class: "quiet" }, `仕分け済み（今は${STATUS_LABEL[task.status]}）`));
    return card;
  }
  const choices = h("div", { class: "choices" });
  for (const choice of REVIEW_CHOICES) {
    choices.append(
      h(
        "button",
        {
          type: "button",
          class: choice.action === "keep" ? "primary" : "",
          onclick: async () => {
            for (const b of choices.querySelectorAll("button")) b.disabled = true;
            try {
              const data = await api("POST", `/api/review/${task.id}`, { action: choice.action });
              $("dropped-count").textContent = String(data.dropped_this_week);
              badge.textContent = STATUS_LABEL[data.task.status];
              card.classList.add("is-done");
              choices.replaceWith(h("p", { class: "quiet" }, choice.result));
            } catch (error) {
              for (const b of choices.querySelectorAll("button")) b.disabled = false;
              showError(error);
            }
          },
        },
        choice.label,
      ),
    );
  }
  card.append(choices);
  return card;
}

async function loadReview() {
  $("review-status").textContent = "読み込み中…";
  const [data] = await Promise.all([api("GET", "/api/review"), loadProjects()]);
  $("review-week").textContent = data.week;
  $("dropped-count").textContent = String(data.dropped_this_week);
  $("review-list").replaceChildren(...data.tasks.map(reviewCard));
  $("review-status").textContent = data.tasks.length
    ? "1件ずつ、続ける・いつか・捨てるを選んでください。"
    : "今週見直すものはありません。";
  loadPush().catch(showError);
}

// --- 週次レビューの通知 ---
// 日曜20時に、見直すものがある週だけ届く。登録は端末ごとで、この画面から付け外しする。

const PUSH_ON = "日曜20時に、見直すものがある週だけ通知します。";

function pushSupported() {
  return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}

function base64UrlToBytes(text) {
  const base64 = text.replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
}

function showPush(subscribed, note) {
  $("push-status").textContent = note ?? (subscribed ? PUSH_ON : "");
  $("push-toggle").textContent = subscribed ? "通知をやめる" : "日曜20時に通知を受け取る";
  $("push-toggle").onclick = () => (subscribed ? stopPush() : startPush()).catch(showError);
  $("push-row").hidden = false;
}

async function loadPush() {
  const registration = pushSupported() && (await swRegistration);
  if (!registration) return;
  const subscription = await registration.pushManager.getSubscription();
  // 登録済みの端末は、念のため送り直してサーバーの記録とそろえる。
  if (subscription) await api("POST", "/api/push/subscriptions", subscription.toJSON());
  showPush(Boolean(subscription));
}

async function startPush() {
  $("push-toggle").disabled = true;
  try {
    const { key } = await api("GET", "/api/push/key");
    if ((await Notification.requestPermission()) !== "granted") {
      showPush(false, "通知が許可されていません。ブラウザかOSの設定で許可してから、もう一度押してください。");
      return;
    }
    const registration = await navigator.serviceWorker.ready; // 購読には動いている Service Worker が要る
    const subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: base64UrlToBytes(key),
    });
    await api("POST", "/api/push/subscriptions", subscription.toJSON());
    showPush(true);
  } finally {
    $("push-toggle").disabled = false;
  }
}

async function stopPush() {
  $("push-toggle").disabled = true;
  try {
    const registration = await swRegistration;
    const subscription = await registration?.pushManager.getSubscription();
    if (subscription) {
      await api("DELETE", "/api/push/subscriptions", { endpoint: subscription.endpoint });
      await subscription.unsubscribe();
    }
    showPush(false);
  } finally {
    $("push-toggle").disabled = false;
  }
}

// --- 画面の切り替え ---

const VIEWS = {
  "#/": { id: "view-home", tab: "home", load: loadHome },
  "#/dormant": { id: "view-dormant", tab: null, load: loadDormant },
  "#/search": { id: "view-search", tab: "search", load: async () => $("search-input").focus() },
  "#/projects": { id: "view-projects", tab: "projects", load: loadProjectsView },
  "#/review": { id: "view-review", tab: "review", load: loadReview },
};

const currentView = () => VIEWS[location.hash] ?? VIEWS["#/"];

function route() {
  const view = currentView();
  for (const { id } of Object.values(VIEWS)) $(id).hidden = id !== view.id;
  for (const tab of document.querySelectorAll(".tabs a")) {
    if (tab.dataset.tab === view.tab) tab.setAttribute("aria-current", "page");
    else tab.removeAttribute("aria-current");
  }
  view.load().catch(showError);
  // 今やると寝かせの画面は自分で件数を読む。ほかの画面では隅の件数だけを読み直す。
  if (view.tab !== "home" && view.tab !== null) {
    api("GET", "/api/tasks").then((d) => setDormantCount(d.dormant_count), () => {});
  }
}

window.addEventListener("hashchange", route);
route();
flushOutbox().catch(showError);


