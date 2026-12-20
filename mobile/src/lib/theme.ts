import { useColorScheme } from "react-native";

// 色は docs/design-system.md の表と web/src/app/globals.css に合わせる。画面には値を直接書かず、ここの名前で使う。

const light = {
  background: "#f6f4ef",
  card: "#fffdf8",
  foreground: "#2b2a27",
  mutedForeground: "#6b675f",
  primary: "#476b5a",
  primaryForeground: "#ffffff",
  accent: "#e3ece6",
  border: "#e2ddd2",
  input: "#8f897e",
  destructive: "#9a3b2f",
  brand: "#f2583e",
};

export type Colors = typeof light;

const dark: Colors = {
  background: "#1c1b19",
  card: "#262522",
  foreground: "#ebe7df",
  mutedForeground: "#a59f94",
  primary: "#8db4a0",
  primaryForeground: "#14201a",
  accent: "#2c3a33",
  border: "#3a3833",
  input: "#8a8478",
  destructive: "#e59a8c",
  brand: "#f2583e",
};

/** 寸法。押せる物は 44 以上、間隔は 4 の倍数、角丸は 12 を基にする。 */
export const size = {
  tap: 44,
  radius: 12,
  text: 16,
  small: 14,
  tiny: 12,
  title: 20,
  lineHeight: 27, // 16px × 1.7
  maxWidth: 576, // 36rem
};

/** ダークは OS の設定に従う。アプリの中に切り替えは置かない。 */
export function useColors(): Colors {
  return useColorScheme() === "dark" ? dark : light;
}
