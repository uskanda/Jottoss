import { useEffect } from "react";
import { Pressable, Text, View } from "react-native";
import { size, useColors } from "@/lib/theme";
import { styles } from "./ui";

export type Toast = { message: string; action?: { label: string; onPress: () => void }; at: number };

const SHOW_MS = 5000;

/** 下に出る短い知らせ。5秒で消える。取り消せる操作には「元に戻す」を付ける。下のタブには重ねない。 */
export function Snackbar({ toast, onDone }: { toast: Toast | null; onDone: () => void }) {
  const c = useColors();
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(onDone, SHOW_MS);
    return () => clearTimeout(timer);
  }, [toast, onDone]);
  if (!toast) return null;
  return (
    <View
      accessibilityLiveRegion="polite"
      style={{
        position: "absolute",
        bottom: 72,
        left: 12,
        right: 12,
        borderRadius: size.radius,
        backgroundColor: c.foreground,
        paddingLeft: 16,
        flexDirection: "row",
        alignItems: "center",
      }}
    >
      <Text style={[styles.body, { flex: 1, color: c.background, paddingVertical: 10 }]}>{toast.message}</Text>
      {toast.action && (
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            toast.action?.onPress();
            onDone();
          }}
          style={{ minHeight: size.tap, justifyContent: "center", paddingHorizontal: 16 }}
        >
          <Text style={[styles.body, { color: c.accent, fontWeight: "600" }]}>{toast.action.label}</Text>
        </Pressable>
      )}
    </View>
  );
}
