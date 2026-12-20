import type { Api } from "@jottoss/shared";
import Constants from "expo-constants";
import * as Device from "expo-device";
import * as Notifications from "expo-notifications";
import { kv } from "./kv";
import { Platform } from "react-native";

// 週次レビューの通知。サーバーが日曜20時に、見直すものがある週だけ Expo の通知サービスへ送る。
// 端末のトークンをサーバーに登録すると届き、外すと届かない。

export type PushState = "unsupported" | "unconfigured" | "off" | "on" | "denied";

const TOKEN_KEY = "jottoss-expo-push-token";
export const CHANNEL_ID = "weekly-review"; // サーバーの src/expo-push.ts と合わせる

/** EAS のプロジェクト id。eas init で app.json に入る。無ければ通知のトークンを作れない。 */
function projectId(): string | null {
  return Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId ?? null;
}

export async function readPush(): Promise<PushState> {
  if (Platform.OS === "web" || !Device.isDevice) return "unsupported";
  if (!projectId()) return "unconfigured";
  return kv.get(TOKEN_KEY) ? "on" : "off";
}

export async function startPush(api: Api): Promise<PushState> {
  if (Platform.OS === "web" || !Device.isDevice) return "unsupported";
  const id = projectId();
  if (!id) return "unconfigured";
  // Android 13 以上は、チャンネルが無いと許可を聞く画面が出ない。
  await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
    name: "週次レビュー",
    importance: Notifications.AndroidImportance.DEFAULT,
  });
  let { status } = await Notifications.getPermissionsAsync();
  if (status !== "granted") ({ status } = await Notifications.requestPermissionsAsync());
  if (status !== "granted") return "denied";
  const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId: id });
  await api.registerExpoToken(token);
  kv.set(TOKEN_KEY, token);
  return "on";
}

export async function stopPush(api: Api): Promise<PushState> {
  const token = kv.get(TOKEN_KEY);
  if (token) await api.unregisterExpoToken(token);
  kv.remove(TOKEN_KEY);
  return "off";
}
