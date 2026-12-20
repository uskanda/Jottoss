import { newId } from "@jottoss/shared";
import { getRandomBytes } from "expo-crypto";

/** React Native には crypto.getRandomValues が無いので、expo-crypto の乱数で ULID を作る。 */
export const taskId = () => newId(getRandomBytes);
