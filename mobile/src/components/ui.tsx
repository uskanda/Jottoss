import type { ReactNode } from "react";
import { Pressable, StyleSheet, Text, TextInput, View, type TextInputProps, type ViewStyle } from "react-native";
import { size, useColors } from "@/lib/theme";

// Web 版の shadcn/ui の部品（web/src/components/ui/）に当たる、アプリの基本の部品。

type ButtonProps = {
  children: ReactNode;
  onPress: () => void;
  variant?: "default" | "outline";
  disabled?: boolean;
  icon?: ReactNode;
  accessibilityLabel?: string;
  style?: ViewStyle;
};

export function Button({ children, onPress, variant = "default", disabled, icon, accessibilityLabel, style }: ButtonProps) {
  const c = useColors();
  const filled = variant === "default";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        filled
          ? { backgroundColor: c.primary }
          : { backgroundColor: c.card, borderColor: c.input, borderWidth: 1 },
        (pressed || disabled) && { opacity: 0.6 },
        style,
      ]}
    >
      {icon}
      <Text style={[styles.buttonText, { color: filled ? c.primaryForeground : c.foreground }]}>{children}</Text>
    </Pressable>
  );
}

export function Field({ label, help, children }: { label: string; help?: string; children: ReactNode }) {
  const c = useColors();
  return (
    <View style={{ gap: 8 }}>
      <Text style={[styles.label, { color: c.foreground }]}>{label}</Text>
      {children}
      {help ? <Text style={[styles.small, { color: c.mutedForeground }]}>{help}</Text> : null}
    </View>
  );
}

export function Input(props: TextInputProps) {
  const c = useColors();
  return (
    <TextInput
      placeholderTextColor={c.mutedForeground}
      {...props}
      style={[
        styles.input,
        { backgroundColor: c.card, borderColor: c.input, color: c.foreground },
        props.multiline && { minHeight: 88, textAlignVertical: "top", paddingTop: 10 },
        props.style,
      ]}
    />
  );
}

/** 付け外しするチップ。選んだ状態は色だけでなく枠と読み上げでも示す。 */
export function Chip({ children, pressed, onPress, dashed }: { children: ReactNode; pressed?: boolean; onPress: () => void; dashed?: boolean }) {
  const c = useColors();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: !!pressed }}
      onPress={onPress}
      style={({ pressed: down }) => [
        styles.chip,
        {
          borderColor: pressed ? c.primary : c.input,
          backgroundColor: pressed ? c.accent : c.card,
          borderStyle: dashed ? "dashed" : "solid",
          borderWidth: pressed ? 2 : 1,
        },
        down && { opacity: 0.6 },
      ]}
    >
      <Text style={[styles.small, { color: pressed ? c.foreground : c.mutedForeground }]}>{children}</Text>
    </Pressable>
  );
}

export function PageTitle({ children }: { children: ReactNode }) {
  const c = useColors();
  return (
    <Text accessibilityRole="header" style={[styles.title, { color: c.foreground }]}>
      {children}
    </Text>
  );
}

/** 状態や空の一覧を伝える一文。 */
export function StatusText({ children }: { children: ReactNode }) {
  const c = useColors();
  if (!children) return null;
  return (
    <Text accessibilityLiveRegion="polite" style={[styles.body, { color: c.mutedForeground, paddingVertical: 12 }]}>
      {children}
    </Text>
  );
}

export function Muted({ children, style }: { children: ReactNode; style?: object }) {
  const c = useColors();
  return <Text style={[styles.small, { color: c.mutedForeground }, style]}>{children}</Text>;
}

export function Badge({ children }: { children: ReactNode }) {
  const c = useColors();
  return (
    <Text style={[styles.badge, { backgroundColor: c.accent, color: c.foreground }]}>
      {children}
    </Text>
  );
}

export const styles = StyleSheet.create({
  body: { fontSize: size.text, lineHeight: size.lineHeight },
  small: { fontSize: size.small, lineHeight: 22 },
  label: { fontSize: size.small, fontWeight: "600" },
  title: { fontSize: size.title, fontWeight: "600", marginTop: 16, marginBottom: 8 },
  button: {
    minHeight: size.tap,
    paddingHorizontal: 16,
    borderRadius: size.radius - 2,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
  },
  buttonText: { fontSize: size.text, fontWeight: "600" },
  input: {
    minHeight: size.tap,
    borderWidth: 1,
    borderRadius: size.radius - 2,
    paddingHorizontal: 12,
    fontSize: size.text,
  },
  chip: { minHeight: size.tap - 8, paddingHorizontal: 12, borderRadius: 999, justifyContent: "center" },
  badge: { fontSize: size.tiny, paddingHorizontal: 8, paddingVertical: 2, borderRadius: 8, overflow: "hidden", marginRight: 8 },
  row: { flexDirection: "row", alignItems: "center" },
  wrap: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
});
