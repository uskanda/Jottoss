import Storage from "expo-sqlite/kv-store";

/** 端末に置く小さな値。Android は expo-sqlite の kv-store に置く。 */
export const kv = {
  get: (key: string): string | null => Storage.getItemSync(key),
  set: (key: string, value: string) => Storage.setItemSync(key, value),
  remove: (key: string) => void Storage.removeItemSync(key),
};
