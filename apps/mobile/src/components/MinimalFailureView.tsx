import { createElement } from "react";
import { Appearance, Pressable, Text, View } from "react-native";

export interface MinimalFailureViewProps {
  readonly title: string;
  readonly detail: string;
  readonly actionLabel: string;
  readonly onRetry: () => void;
  readonly numberOfLines?: number;
}

// Keep this leaf free of App/i18n/theme imports so index.ts defers App's module graph until startup settles.
export function MinimalFailureView(props: MinimalFailureViewProps) {
  const dark = Appearance.getColorScheme() === "dark";
  return createElement(
    View,
    {
      style: {
        flex: 1,
        alignItems: "center",
        justifyContent: "center",
        padding: 24,
        gap: 12,
        backgroundColor: dark ? "#000000" : "#ffffff",
      },
    },
    createElement(
      Text,
      { style: { fontSize: 18, fontWeight: "700", color: dark ? "#f5f5f5" : "#111111" } },
      props.title,
    ),
    createElement(
      Text,
      {
        selectable: true,
        ...(props.numberOfLines === undefined ? {} : { numberOfLines: props.numberOfLines }),
        style: { fontSize: 12, textAlign: "center", color: dark ? "#fca5a5" : "#b91c1c" },
      },
      props.detail,
    ),
    createElement(
      Pressable,
      {
        accessibilityRole: "button",
        onPress: props.onRetry,
        style: {
          marginTop: 8,
          paddingHorizontal: 20,
          paddingVertical: 12,
          borderRadius: 999,
          backgroundColor: dark ? "#f5f5f5" : "#111111",
        },
      },
      createElement(
        Text,
        { style: { fontSize: 15, fontWeight: "600", color: dark ? "#111111" : "#ffffff" } },
        props.actionLabel,
      ),
    ),
  );
}
