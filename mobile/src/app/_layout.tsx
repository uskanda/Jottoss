import * as Notifications from "expo-notifications";
import { router, Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useEffect } from "react";
import { Platform } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { AppProvider } from "@/components/app-provider";
import { useColors } from "@/lib/theme";

// 通知を押したら、通知が指す画面（週次レビュー）を開く。
function useNotificationLinks() {
  const response = Platform.OS === "web" ? null : Notifications.useLastNotificationResponse();
  useEffect(() => {
    const url = response?.notification.request.content.data?.url;
    if (url === "/review") router.navigate("/review");
  }, [response]);
}

export default function RootLayout() {
  const c = useColors();
  useNotificationLinks();
  return (
    <SafeAreaProvider>
      <AppProvider>
        <StatusBar style="auto" />
        <Stack
          screenOptions={{
            headerStyle: { backgroundColor: c.background },
            headerTintColor: c.foreground,
            headerShadowVisible: false,
            contentStyle: { backgroundColor: c.background },
          }}
        >
          <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
          <Stack.Screen name="dormant" options={{ title: "寝かせ" }} />
          <Stack.Screen name="task/[id]" options={{ title: "タスクを直す", presentation: "modal" }} />
          <Stack.Screen name="settings" options={{ title: "設定" }} />
        </Stack>
      </AppProvider>
    </SafeAreaProvider>
  );
}
