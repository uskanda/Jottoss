// 右クリックのメニューとツールバーのボタンから、Jottoss にメモを入れる。
// 認証はブラウザーの Cloudflare Access のログイン（Cookie）を使う。拡張は秘密の値を持たない。
import { createOutbox, sendMemo } from "./outbox.js";

// 接続先は manifest.json の host_permissions だけに書く。
const ORIGIN = new URL(chrome.runtime.getManifest().host_permissions[0]).origin;
// 送信待ちは1件ずつ別のキーに置く。同時に入れても、互いの変更を消さない。
const PENDING = "pending:";
const RETRY = "retry";
const RETRY_MINUTES = 5;
const NOTICE_MS = 5000;
const READ_MS = 1000;

const outbox = createOutbox({
  load: async () =>
    Object.entries(await chrome.storage.local.get(null))
      .filter(([key]) => key.startsWith(PENDING))
      .map(([, memo]) => memo)
      .sort((a, b) => a.createdAt - b.createdAt),
  put: (memo) => chrome.storage.local.set({ [PENDING + memo.id]: memo }),
  remove: (id) => chrome.storage.local.remove(PENDING + id),
  send: (memo) => sendMemo(fetch, ORIGIN, memo),
  onRejected: (memo, message) => notify("メモに入れられませんでした", `${message}\n${preview(memo.body)}`),
  newId: () => crypto.randomUUID(),
  now: () => Date.now(),
});

// 送り直しのアラームは常に置いておく。送信待ちが無いときは、端末の中を見るだけで終わる。
chrome.alarms.get(RETRY).then((alarm) => alarm ?? chrome.alarms.create(RETRY, { periodInMinutes: RETRY_MINUTES }));

chrome.runtime.onInstalled.addListener(async () => {
  await chrome.contextMenus.removeAll();
  const web = ["http://*/*", "https://*/*"];
  chrome.contextMenus.create({ id: "selection", title: "選択した文字列をメモに入れる", contexts: ["selection"] });
  chrome.contextMenus.create({ id: "link", title: "リンクの URL をメモに入れる", contexts: ["link"], targetUrlPatterns: web });
  chrome.contextMenus.create({ id: "page", title: "このページの URL をメモに入れる", contexts: ["page", "frame"], documentUrlPatterns: web });
  chrome.contextMenus.create({ id: "open", title: "Jottoss のメモを開く", contexts: ["action"] });
  await resend();
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId === "selection") await add(await selectedText(info, tab));
  else if (info.menuItemId === "link") await add(info.linkUrl);
  else if (info.menuItemId === "page") await addPage(tab?.url ?? info.pageUrl);
  else if (info.menuItemId === "open") await openMemos();
});

chrome.action.onClicked.addListener((tab) => addPage(tab.url));

chrome.runtime.onStartup.addListener(resend);
chrome.alarms.onAlarm.addListener((alarm) => alarm.name === RETRY && resend());

chrome.notifications.onClicked.addListener(async (id) => {
  await chrome.notifications.clear(id);
  await openMemos();
});

/**
 * メニューが渡す selectionText は改行が空白に変わるので、ページから読み直す。
 * PDF や別サイトの枠など、ページからすぐに読めない所では selectionText を使う。
 */
async function selectedText(info, tab) {
  try {
    const injected = await Promise.race([
      chrome.scripting.executeScript({
        target: { tabId: tab.id, frameIds: [info.frameId ?? 0] },
        func: () => getSelection()?.toString() ?? "",
        injectImmediately: true, // 読み込み中のページでも待たない
      }),
      new Promise((resolve) => setTimeout(resolve, READ_MS, [])),
    ]);
    const text = injected[0]?.result?.trim();
    if (text) return text;
  } catch {
    // 下の selectionText を使う
  }
  return (info.selectionText ?? "").trim();
}

async function addPage(url) {
  if (/^https?:/.test(url ?? "")) await add(url);
  else await notify("このページの URL は入れられません", "http か https のページで使えます。");
}

async function add(body) {
  if (!body) return notify("メモに入れられませんでした", "選択した文字列を読めませんでした。");
  let result;
  try {
    result = await outbox.add(body);
  } catch (e) {
    console.error(e);
    return notify("メモに入れられませんでした", "端末に保存できませんでした。もう一度試してください。");
  }
  await showPending();
  if (result.kind === "sent") await notify("メモに入れました", preview(body));
  else if (result.kind === "login") await notify("ログインが切れています", "ここを押してログインしてください。メモは預かっていて、後で自動で送ります。");
  else if (result.kind === "offline") await notify("まだ送れていません", "メモは預かっていて、後で自動で送ります。");
}

async function resend() {
  await outbox.flush();
  await showPending();
}

/** 送信待ちの件数をアイコンに出す。 */
async function showPending() {
  const count = await outbox.count();
  await chrome.action.setBadgeBackgroundColor({ color: "#476b5a" });
  await chrome.action.setBadgeText({ text: count ? String(count) : "" });
}

async function openMemos() {
  await chrome.tabs.create({ url: `${ORIGIN}/inbox` });
}

const preview = (text) => (text.length > 80 ? `${text.slice(0, 80)}…` : text);

async function notify(title, message) {
  const id = await chrome.notifications.create({ type: "basic", iconUrl: "icons/icon-128.png", title, message, silent: true });
  setTimeout(() => chrome.notifications.clear(id), NOTICE_MS);
}
