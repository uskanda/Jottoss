import { REVIEW_CHOICES, STATUS_LABEL, taskMeta, type ReviewItem, type WeeklyReview } from "@jottoss/shared";
import { useFocusEffect } from "expo-router";
import { Bell, BellOff } from "lucide-react-native";
import { useCallback, useEffect, useState } from "react";
import { Text, View } from "react-native";
import { useApp } from "@/components/app-provider";
import { Screen } from "@/components/screen";
import { Badge, Button, Muted, PageTitle, StatusText, styles } from "@/components/ui";
import { readPush, startPush, stopPush, type PushState } from "@/lib/push";
import { size, useColors } from "@/lib/theme";

/** 今週のレビュー。3〜5件だけを、続ける・いつか・捨てるに仕分ける。 */
export default function ReviewScreen() {
  const c = useColors();
  const { api, loadProjects, showError } = useApp();
  const [review, setReview] = useState<WeeklyReview | null>(null);

  useFocusEffect(
    useCallback(() => {
      Promise.all([api.review(), loadProjects()]).then(([data]) => setReview(data), showError);
    }, [api, loadProjects, showError]),
  );

  const sorted = (item: ReviewItem, dropped: number) =>
    setReview((r) => r && { ...r, dropped_this_week: dropped, tasks: r.tasks.map((t) => (t.id === item.id ? item : t)) });

  return (
    <Screen>
      <PageTitle>
        今週のレビュー <Text style={{ fontSize: size.text, fontWeight: "400", color: c.mutedForeground }}>{review?.week}</Text>
      </PageTitle>
      <View style={{ marginVertical: 12, borderRadius: size.radius + 4, backgroundColor: c.accent, paddingHorizontal: 16, paddingVertical: 12 }}>
        <Text style={[styles.body, { color: c.foreground }]}>
          今週捨てた <Text style={{ fontSize: 24, fontWeight: "700" }}>{review?.dropped_this_week ?? 0}</Text> 件
        </Text>
        <Muted>捨てるのは、やらないと決められたということです。</Muted>
      </View>
      <StatusText>
        {!review ? "読み込み中…" : review.tasks.length ? "1件ずつ、続ける・いつか・捨てるを選んでください。" : "今週見直すものはありません。"}
      </StatusText>
      <View style={{ gap: 12 }}>
        {review?.tasks.map((item) => <ReviewCard key={item.id} item={item} onSorted={sorted} />)}
      </View>
      <Muted style={{ marginTop: 16 }}>選ばなかったものはそのまま残り、4週間後にまた候補になります。</Muted>
      <PushRow />
    </Screen>
  );
}

function ReviewCard({ item, onSorted }: { item: ReviewItem; onSorted: (item: ReviewItem, dropped: number) => void }) {
  const c = useColors();
  const { api, projects, showError } = useApp();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const meta = taskMeta(item, projects);

  const choose = async (choice: (typeof REVIEW_CHOICES)[number]) => {
    setBusy(true);
    try {
      const data = await api.sort(item.id, choice.action);
      setResult(choice.result);
      onSorted({ ...data.task, reviewed: true }, data.dropped_this_week);
    } catch (e) {
      setBusy(false);
      showError(e);
    }
  };

  return (
    <View style={{ borderRadius: size.radius + 4, borderWidth: 1, borderColor: c.border, backgroundColor: c.card, padding: 16, opacity: item.reviewed ? 0.7 : 1 }}>
      <Text style={[styles.body, { color: c.foreground, fontWeight: "500" }]}>
        <Badge>{STATUS_LABEL[item.status]}</Badge>
        {item.title}
      </Text>
      {meta ? <Muted>{meta}</Muted> : null}
      {item.reviewed ? (
        <Text accessibilityLiveRegion="polite" style={[styles.body, { color: c.mutedForeground, marginTop: 8 }]}>
          {result ?? `仕分け済み（今は${STATUS_LABEL[item.status]}）`}
        </Text>
      ) : (
        <View style={{ flexDirection: "row", gap: 8, marginTop: 12 }}>
          {REVIEW_CHOICES.map((choice) => (
            <Button key={choice.action} variant={choice.action === "keep" ? "default" : "outline"} disabled={busy} onPress={() => choose(choice)} style={{ flex: 1 }}>
              {choice.label}
            </Button>
          ))}
        </View>
      )}
    </View>
  );
}

const PUSH_NOTE: Record<PushState, string> = {
  unsupported: "通知は Android の実機で使えます。",
  unconfigured: "通知はまだ使えません。アプリを作るときに通知の設定が要ります（README の手順）。",
  off: "日曜20時に、見直すものがある週だけ通知できます。",
  on: "日曜20時に、見直すものがある週だけ通知します。",
  denied: "通知が許可されていません。Android の設定で Jottoss の通知を許可してから、もう一度押してください。",
};

/** 週次レビューの通知の付け外し。登録は端末ごとなので、この画面で切り替える。 */
function PushRow() {
  const c = useColors();
  const { api, showError } = useApp();
  const [state, setState] = useState<PushState | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    readPush().then(setState, () => setState("unsupported"));
  }, []);

  const toggle = async () => {
    setBusy(true);
    try {
      setState(await (state === "on" ? stopPush(api) : startPush(api)));
    } catch (e) {
      showError(e);
    } finally {
      setBusy(false);
    }
  };

  if (!state) return null;
  const usable = state === "off" || state === "on" || state === "denied";
  return (
    <View style={{ marginTop: 24, gap: 8, borderTopWidth: 1, borderTopColor: c.border, paddingTop: 16 }}>
      <Muted>{PUSH_NOTE[state]}</Muted>
      {usable && (
        <Button
          variant="outline"
          disabled={busy}
          onPress={toggle}
          icon={state === "on" ? <BellOff size={16} color={c.foreground} /> : <Bell size={16} color={c.foreground} />}
        >
          {state === "on" ? "通知を止める" : "通知を受け取る"}
        </Button>
      )}
    </View>
  );
}
