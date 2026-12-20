import * as SecureStore from "expo-secure-store";

// どの Jottoss に、どの鍵で繋ぐか。Cloudflare Access の Service Token は端末の安全な保管場所に置く。

export { normalizeUrl, type Connection } from "./connection.shared";
import type { Connection } from "./connection.shared";

const KEY = "jottoss-connection";

export async function loadConnection(): Promise<Connection | null> {
  const raw = await SecureStore.getItemAsync(KEY);
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Connection;
    return typeof value.url === "string" ? value : null;
  } catch {
    return null;
  }
}

export async function saveConnection(connection: Connection): Promise<void> {
  await SecureStore.setItemAsync(KEY, JSON.stringify(connection));
}

export async function clearConnection(): Promise<void> {
  await SecureStore.deleteItemAsync(KEY);
}
