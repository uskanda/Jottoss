import { router } from "expo-router";
import { X } from "lucide-react-native";
import { Pressable, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { size, useColors } from "@/lib/theme";
import { styles } from "./ui";

export type ShownError = { message: string; settings: boolean };

/** 失敗は画面の上の帯で知らせ、閉じるまで残す。入れないときは設定への道を出す。 */
export function ErrorBanner({ error, onClose }: { error: ShownError | null; onClose: () => void }) {
  const c = useColors();
  const insets = useSafeAreaInsets();
  if (!error) return null;
  return (
    <View
      accessibilityRole="alert"
      style={{
        position: "absolute",
        top: insets.top + 4,
        left: 12,
        right: 12,
        borderRadius: size.radius,
        borderWidth: 1,
        borderColor: c.destructive,
        backgroundColor: c.card,
        paddingLeft: 16,
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
      }}
    >
      <Text style={[styles.body, { flex: 1, color: c.destructive, paddingVertical: 10 }]}>{error.message}</Text>
      {error.settings && (
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            onClose();
            router.push("/settings");
          }}
          style={{ minHeight: size.tap, justifyContent: "center", paddingHorizontal: 8 }}
        >
          <Text style={[styles.body, { color: c.primary, fontWeight: "600" }]}>設定</Text>
        </Pressable>
      )}
      <Pressable accessibilityRole="button" accessibilityLabel="閉じる" onPress={onClose} style={{ width: size.tap, height: size.tap, alignItems: "center", justifyContent: "center" }}>
        <X size={20} color={c.mutedForeground} />
      </Pressable>
    </View>
  );
}
