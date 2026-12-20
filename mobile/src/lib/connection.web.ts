// Web で画面を確かめるときだけ使う。expo-secure-store は Web に無いので、localStorage に置く。
export { normalizeUrl, type Connection } from "./connection.shared";
import type { Connection } from "./connection.shared";

const KEY = "jottoss-connection";

export async function loadConnection(): Promise<Connection | null> {
  const raw = localStorage.getItem(KEY);
  return raw ? (JSON.parse(raw) as Connection) : null;
}

export async function saveConnection(connection: Connection): Promise<void> {
  localStorage.setItem(KEY, JSON.stringify(connection));
}

export async function clearConnection(): Promise<void> {
  localStorage.removeItem(KEY);
}
