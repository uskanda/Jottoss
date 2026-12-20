/** Web で画面を確かめるときだけ使う。expo-sqlite の Web 版は wasm の設定が要るので、localStorage で代える。 */
export const kv = {
  get: (key: string): string | null => localStorage.getItem(key),
  set: (key: string, value: string) => localStorage.setItem(key, value),
  remove: (key: string) => localStorage.removeItem(key),
};
