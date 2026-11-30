import { mFallback, msg } from "gt-i18n";
import type { MFunctionType } from "gt-i18n/types";
import { formatTokens } from "@t3tools/shared/tokenFormat";

import type { ContextWindowDisplay } from "./contextWindow.ts";

export function contextWindowCopy(
  display: ContextWindowDisplay,
  locale: string,
  resolve: MFunctionType = mFallback,
) {
  if (display.status !== "ready") {
    return {
      label: resolve(
        display.status === "updating" ? msg("Context updating") : msg("Context unavailable"),
      ),
      detail: resolve(
        display.status === "updating"
          ? msg("Waiting for context usage for the current model.")
          : msg("Context usage for this session is unavailable."),
      ),
    };
  }
  const { usage } = display;
  return {
    label:
      usage.usedPercentage === null
        ? resolve(msg("Context: {tokens} tokens"), { tokens: formatTokens(usage.usedTokens) })
        : resolve(msg("Context {percent}%"), { percent: Math.round(usage.usedPercentage) }),
    detail:
      usage.maxTokens == null
        ? resolve(msg("{used} tokens used. Window limit unavailable."), {
            used: usage.usedTokens.toLocaleString(locale),
          })
        : resolve(msg("{used} / {max} tokens"), {
            used: usage.usedTokens.toLocaleString(locale),
            max: usage.maxTokens.toLocaleString(locale),
          }),
  };
}
