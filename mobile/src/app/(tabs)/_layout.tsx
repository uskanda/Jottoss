import { Redirect, router, Tabs } from "expo-router";
import { CalendarCheck, Folder, ListTodo, Moon, Search, Settings, type LucideIcon } from "lucide-react-native";
import { ActivityIndicator, Image, Pressable, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useApp } from "@/components/app-provider";
import { styles } from "@/components/ui";
import { size, useColors } from "@/lib/theme";

const TABS: { name: string; title: string; icon: LucideIcon }[] = [
  { name: "index", title: "今やる", icon: ListTodo },
  { name: "search", title: "探す", icon: Search },
  { name: "projects", title: "プロジェクト", icon: Folder },
  { name: "review", title: "レビュー", icon: CalendarCheck },
];

/** 上の帯。左に名前、右に寝かせの件数と設定。寝かせはタブに置かない（docs/design-system.md）。 */
function AppHeader() {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const { dormantCount } = useApp();
  return (
    <View style={[styles.row, { paddingTop: insets.top, paddingHorizontal: 12, backgroundColor: c.background, justifyContent: "space-between" }]}>
      <View style={[styles.row, { gap: 8, minHeight: size.tap }]}>
        <Image source={require("../../../assets/icon.png")} style={{ width: 28, height: 28, borderRadius: 6 }} accessibilityIgnoresInvertColors />
        <Text style={{ fontSize: 18, fontWeight: "600", color: c.foreground }}>Jottoss</Text>
      </View>
      <View style={styles.row}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`寝かせの一覧を開く（${dormantCount ?? "-"}件）`}
          onPress={() => router.push("/dormant")}
          style={({ pressed }) => [styles.row, { minHeight: size.tap, paddingHorizontal: 12, gap: 6, borderRadius: 999 }, pressed && { backgroundColor: c.accent }]}
        >
          <Moon size={16} color={c.mutedForeground} />
          <Text style={[styles.small, { color: c.mutedForeground }]}>寝かせ {dormantCount ?? "-"}</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="設定を開く"
          onPress={() => router.push("/settings")}
          style={{ width: size.tap, height: size.tap, alignItems: "center", justifyContent: "center" }}
        >
          <Settings size={20} color={c.mutedForeground} />
        </Pressable>
      </View>
    </View>
  );
}

export default function TabLayout() {
  const c = useColors();
  const { connection } = useApp();
  const insets = useSafeAreaInsets();
  if (connection === undefined) {
    return (
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: c.background }}>
        <ActivityIndicator color={c.primary} />
      </View>
    );
  }
  if (connection === null) return <Redirect href="/settings" />;
  return (
    <Tabs
      screenOptions={{
        header: () => <AppHeader />,
        tabBarActiveTintColor: c.primary,
        tabBarInactiveTintColor: c.mutedForeground,
        tabBarStyle: {
          backgroundColor: c.card,
          borderTopColor: c.border,
          height: 64 + insets.bottom,
          paddingTop: 4,
          paddingBottom: 4 + insets.bottom,
        },
        tabBarLabelStyle: { fontSize: size.tiny, lineHeight: size.tiny + 4 },
        sceneStyle: { backgroundColor: c.background },
      }}
    >
      {TABS.map(({ name, title, icon: Icon }) => (
        <Tabs.Screen
          key={name}
          name={name}
          options={{ title, tabBarIcon: ({ color, focused }) => <Icon size={20} color={color} strokeWidth={focused ? 2.25 : 1.75} /> }}
        />
      ))}
    </Tabs>
  );
}
