import { DateTimePickerAndroid } from "@react-native-community/datetimepicker";
import { CalendarDays, X } from "lucide-react-native";
import { Platform, Pressable, Text, View } from "react-native";
import { size, useColors } from "@/lib/theme";
import { Input, styles } from "./ui";

/** 日付は YYYY-MM-DD で持つ。端末の暦で選び、消すボタンで空に戻せる。 */
export function DateField({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  const c = useColors();
  if (Platform.OS === "web") {
    return <Input accessibilityLabel={label} value={value} onChangeText={onChange} placeholder="YYYY-MM-DD" />;
  }
  const open = () =>
    DateTimePickerAndroid.open({
      value: value ? new Date(`${value}T00:00:00`) : new Date(),
      mode: "date",
      onChange: (event, date) => {
        if (event.type !== "set" || !date) return;
        const pad = (n: number) => String(n).padStart(2, "0");
        onChange(`${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`);
      },
    });
  return (
    <View style={[styles.row, { gap: 4 }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label}を選ぶ（${value || "なし"}）`}
        onPress={open}
        style={[styles.input, styles.row, { flex: 1, gap: 8, backgroundColor: c.card, borderColor: c.input }]}
      >
        <CalendarDays size={16} color={c.mutedForeground} />
        <Text style={[styles.body, { color: value ? c.foreground : c.mutedForeground }]}>{value || "なし"}</Text>
      </Pressable>
      {value ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${label}を消す`}
          onPress={() => onChange("")}
          style={{ width: size.tap, height: size.tap, alignItems: "center", justifyContent: "center" }}
        >
          <X size={18} color={c.mutedForeground} />
        </Pressable>
      ) : null}
    </View>
  );
}
