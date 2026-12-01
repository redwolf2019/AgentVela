import { msg } from "gt-react";
import { create } from "zustand";

export const toolLabels = {
  base64: msg("Base64"),
  json: msg("JSON"),
  url: msg("URL parameters"),
  timestamp: msg("Unix timestamp"),
  uuid: msg("UUID v7"),
  cron: msg("Cron expression"),
  diff: msg("Text diff"),
  password: msg("Password generator"),
};
export type Tool = keyof typeof toolLabels;
type InputKey = Exclude<Tool, "password" | "uuid"> | "revised" | "zone" | "unit";

export const useToolbox = create<{
  open: boolean;
  tool: Tool;
  drafts: Partial<Record<InputKey, string>>;
}>(() => ({ open: false, tool: "base64", drafts: {} }));

export function useToolInput(key: InputKey) {
  const value = useToolbox((state) => state.drafts[key] ?? "");
  const setValue = (text: string) =>
    useToolbox.setState((state) => ({
      drafts: { ...state.drafts, [key]: text },
    }));
  return [value, setValue] as const;
}
