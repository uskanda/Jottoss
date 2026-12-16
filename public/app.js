// Jottoss の PWA。画面は4つ（今やる・寝かせ・探す・レビュー）で、URL の # で切り替える。

const STATUS_LABEL = { active: "今やる", dormant: "寝かせ", someday: "いつか", done: "完了", dropped: "捨てた" };
const REVIEW_CHOICES = [
  { action: "keep", label: "続ける", result: "続けることにしました" },
  { action: "someday", label: "いつか", result: "いつかに回しました" },
  { action: "drop", label: "捨てる", result: "捨てました" },
];

const $ = (id) => document.getElementById(id);

class UiError extends Error {
  constructor(message, { reload = false } = {}) {
    super(message);
    this.reload = reload;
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
    throw new UiError("通信できませんでした。電波の良いところで、もう一度試してください。");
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

function meta(task) {
  const parts = [];
  if (task.hard_due) parts.push(`期限 ${task.hard_due}`);
  if (task.soft_target) parts.push(`目安 ${task.soft_target}`);
  return parts.length ? h("span", { class: "meta" }, parts.join("・")) : null;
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
  item.append(check, h("span", { class: "title" }, task.title, meta(task)));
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

function renderHomeStatus() {
  const empty = $("active-list").children.length === 0;
  $("home-status").textContent = empty ? "今やるものはありません。思いついたら1行で入れてください。" : "";
  $("home-status").hidden = !empty;
}

async function loadHome() {
  const data = await api("GET", "/api/tasks");
  $("active-list").replaceChildren(...data.tasks.map(activeItem));
  setDormantCount(data.dormant_count);
  renderHomeStatus();
}

$("capture").addEventListener("submit", async (event) => {
  event.preventDefault();
  const input = $("capture-input");
  const title = input.value.trim();
  if (!title) return;
  input.value = "";
  const pending = h("li", { class: "task is-pending" }, h("span", { class: "check" }), h("span", { class: "title" }, title));
  $("active-list").prepend(pending);
  renderHomeStatus();
  try {
    const { task } = await api("POST", "/api/tasks", { title });
    pending.replaceWith(activeItem(task));
  } catch (error) {
    pending.remove();
    if (!input.value) input.value = title; // 入れた文字を失わない
    renderHomeStatus();
    showError(error);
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
  const data = await api("GET", "/api/tasks?status=dormant");
  setDormantCount(data.dormant_count);
  const items = data.tasks.map((task) => {
    const item = h("li", { class: "task" }, h("span", { class: "title" }, task.title, meta(task)));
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
  const data = await api("GET", `/api/tasks?q=${encodeURIComponent(q)}`);
  if (seq !== searchSeq) return; // 後から打った語の結果を優先する
  const items = data.tasks.map((task) => {
    const label = h("span", { class: "badge" }, STATUS_LABEL[task.status] ?? task.status);
    const item = h("li", { class: "task" }, h("span", { class: "title" }, label, task.title, meta(task)));
    if (task.status !== "active") item.append(restoreButton(item, task));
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

// --- レビュー ---

function reviewCard(task) {
  const badge = h("span", { class: "badge" }, STATUS_LABEL[task.status]);
  const card = h("li", { class: "card" }, h("p", { class: "title" }, badge, task.title));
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
  const data = await api("GET", "/api/review");
  $("review-week").textContent = data.week;
  $("dropped-count").textContent = String(data.dropped_this_week);
  $("review-list").replaceChildren(...data.tasks.map(reviewCard));
  $("review-status").textContent = data.tasks.length
    ? "1件ずつ、続ける・いつか・捨てるを選んでください。"
    : "今週見直すものはありません。";
}

// --- 画面の切り替え ---

const VIEWS = {
  "#/": { id: "view-home", tab: "home", load: loadHome },
  "#/dormant": { id: "view-dormant", tab: null, load: loadDormant },
  "#/search": { id: "view-search", tab: "search", load: async () => $("search-input").focus() },
  "#/review": { id: "view-review", tab: "review", load: loadReview },
};

function route() {
  const view = VIEWS[location.hash] ?? VIEWS["#/"];
  for (const { id } of Object.values(VIEWS)) $(id).hidden = id !== view.id;
  for (const tab of document.querySelectorAll(".tabs a")) {
    if (tab.dataset.tab === view.tab) tab.setAttribute("aria-current", "page");
    else tab.removeAttribute("aria-current");
  }
  view.load().catch(showError);
  // 今やると寝かせの画面は自分で件数を読む。ほかの画面では隅の件数だけを読み直す。
  if (view.tab === "search" || view.tab === "review") {
    api("GET", "/api/tasks").then((d) => setDormantCount(d.dormant_count), () => {});
  }
}

window.addEventListener("hashchange", route);
route();

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("/sw.js").catch(() => {});
}
