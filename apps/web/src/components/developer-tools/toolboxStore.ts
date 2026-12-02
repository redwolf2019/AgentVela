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
type InputKey =
  | Exclude<Tool, "password">
  | "revised"
  | "zone"
  | "unit"
  | "localDate"
  | "dateUnit"
  | "partsUnit"
  | "year"
  | "month"
  | "day"
  | "hour"
  | "minute"
  | "second";

export const useToolbox = create<{
  open: boolean;
  tool: Tool;
  drafts: Partial<Record<InputKey, string>>;
}>(() => ({ open: false, tool: "base64", drafts: { uuid: "1" } }));

export function selectTool(tool: Tool) {
  useToolbox.setState((state) => {
    if (tool !== "timestamp" || state.drafts.timestamp !== undefined) return { tool };
    const now = new Date();
    return {
      tool,
      drafts: {
        ...state.drafts,
        timestamp: String(Math.floor(now.getTime() / 1000)),
        year: String(now.getFullYear()),
      },
    };
  });
}

export function useToolInput(key: InputKey) {
  const value = useToolbox((state) => state.drafts[key] ?? "");
  const setValue = (text: string) =>
    useToolbox.setState((state) => ({
      drafts: { ...state.drafts, [key]: text },
    }));
  return [value, setValue] as const;
}
