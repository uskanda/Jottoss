import type { ReactNode } from "react";
import { RefreshControl, ScrollView, View } from "react-native";
import { size, useColors } from "@/lib/theme";

/** 画面の中身。幅は 36rem まで、下に引くと読み直す。 */
export function Screen({ children, refreshing = false, onRefresh }: { children: ReactNode; refreshing?: boolean; onRefresh?: () => void }) {
  const c = useColors();
  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: c.background }}
      contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 32 }}
      keyboardShouldPersistTaps="handled"
      refreshControl={onRefresh ? <RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={[c.primary]} /> : undefined}
    >
      <View style={{ width: "100%", maxWidth: size.maxWidth, alignSelf: "center" }}>{children}</View>
    </ScrollView>
  );
}
