import { router } from "expo-router";
import { useEffect, useState } from "react";
import { Text, View } from "react-native";
import { useApp } from "@/components/app-provider";
import { Screen } from "@/components/screen";
import { Button, Field, Input, Muted, PageTitle, styles } from "@/components/ui";
import { apiFor, UiError } from "@/lib/api";
import { normalizeUrl } from "@/lib/connection";
import { useColors } from "@/lib/theme";

const DEFAULT_URL = "https://jottoss.uskan.dev";

/**
 * 接続の設定。Cloudflare Access の Service Token（Client ID と Client Secret）で入る。
 * 初めて開いたときはこの画面から始まる。保存する前に一覧を1回読み、入れることを確かめる。
 */
export default function SettingsScreen() {
  const c = useColors();
  const { connection, connect, disconnect } = useApp();
  const [url, setUrl] = useState(DEFAULT_URL);
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!connection) return;
    setUrl(connection.url);
    setClientId(connection.clientId);
  }, [connection]);

  const save = async () => {
    const normalized = normalizeUrl(url);
    if (!normalized) return setMessage({ text: "URL は https で始まるものにしてください。", error: true });
    // Secret を空のまま保存したときは、今の Secret を使い続ける。
    const next = { url: normalized, clientId: clientId.trim(), clientSecret: clientSecret.trim() || connection?.clientSecret || "" };
    setBusy(true);
    setMessage(null);
    try {
      await apiFor(next).listTasks({ status: "dormant" });
      await connect(next);
      setClientSecret("");
      setMessage({ text: "つながりました。", error: false });
      if (!connection) router.replace("/");
    } catch (e) {
      setMessage({ text: e instanceof UiError ? e.message : "つながりませんでした。", error: true });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen>
      {!connection && <PageTitle>Jottoss につなぐ</PageTitle>}
      <Muted style={{ marginVertical: 12 }}>
        Cloudflare Access の Service Token で入ります。Zero Trust の画面でこの端末用の Token を作り、Client ID と Client Secret を入れてください。
      </Muted>
      <View style={{ gap: 16 }}>
        <Field label="URL">
          <Input accessibilityLabel="URL" value={url} onChangeText={setUrl} autoCapitalize="none" autoCorrect={false} keyboardType="url" />
        </Field>
        <Field label="Client ID">
          <Input accessibilityLabel="Client ID" value={clientId} onChangeText={setClientId} autoCapitalize="none" autoCorrect={false} placeholder="xxxx.access" />
        </Field>
        <Field label="Client Secret" help={connection ? "変えないときは空のままにしてください。" : undefined}>
          <Input
            accessibilityLabel="Client Secret"
            value={clientSecret}
            onChangeText={setClientSecret}
            autoCapitalize="none"
            autoCorrect={false}
            secureTextEntry
            placeholder={connection ? "保存済み" : undefined}
          />
        </Field>
        {message && (
          <Text accessibilityLiveRegion="polite" style={[styles.body, { color: message.error ? c.destructive : c.primary }]}>
            {message.text}
          </Text>
        )}
        <Button disabled={busy} onPress={save}>
          {busy ? "確かめています…" : "つないで保存する"}
        </Button>
        {connection && (
          <Button variant="outline" onPress={() => void disconnect()}>
            この端末の接続を消す
          </Button>
        )}
      </View>
    </Screen>
  );
}
