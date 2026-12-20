import { api } from "./api";
import { registerServiceWorker } from "./service-worker";

// 週次レビューの通知。日曜20時に、見直すものがある週だけ届く。購読は端末ごとに付け外しする。

export type PushState = "unsupported" | "off" | "on" | "denied";

export function pushSupported(): boolean {
  return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}

function base64UrlToBytes(text: string): Uint8Array<ArrayBuffer> {
  const base64 = text.replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
}

/** 今の購読を読む。登録済みの端末は、念のため送り直してサーバーの記録とそろえる。 */
export async function readPush(): Promise<PushState> {
  const registration = pushSupported() ? await registerServiceWorker() : null;
  if (!registration) return "unsupported";
  const subscription = await registration.pushManager.getSubscription();
  if (subscription) await api.subscribePush(subscription.toJSON());
  return subscription ? "on" : "off";
}

export async function startPush(): Promise<PushState> {
  const { key } = await api.pushKey();
  if ((await Notification.requestPermission()) !== "granted") return "denied";
  const registration = await navigator.serviceWorker.ready; // 購読には動いている Service Worker が要る
  const subscription = await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: base64UrlToBytes(key),
  });
  await api.subscribePush(subscription.toJSON());
  return "on";
}

export async function stopPush(): Promise<PushState> {
  const registration = await registerServiceWorker();
  const subscription = await registration?.pushManager.getSubscription();
  if (subscription) {
    await api.unsubscribePush(subscription.endpoint);
    await subscription.unsubscribe();
  }
  return "off";
}
