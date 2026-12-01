import { useGT, useLocale, useMessages } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { deriveContextWindowDisplay } from "@t3tools/client-runtime/state/context-window";
import { contextWindowCopy } from "@t3tools/client-runtime/state/context-window-copy";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";

import { AppText } from "../../components/ui/AppText";
import { FitSheet } from "../../components/ui/FitSheet";
import { Sheet } from "../../components/ui/Sheet";
import { cn } from "../../lib/cn";
import { useQuietThreadStructure } from "../../state/use-thread-detail";

export function ComposerContextUsage(props: { readonly thread: EnvironmentThreadShell | null }) {
  const thread = useQuietThreadStructure(
    props.thread && {
      environmentId: props.thread.environmentId,
      threadId: props.thread.id,
    },
  );
  const gt = useGT();
  const locale = useLocale();
  const messages = useMessages();
  const [open, setOpen] = useState(false);
  const display = deriveContextWindowDisplay(
    thread?.projection ?? null,
    props.thread?.modelSelection,
  );
  const copy = contextWindowCopy(display, locale, messages);
  const percentage = display.usage?.usedPercentage ?? 0;
  return (
    <>
      <Pressable
        accessibilityLabel={copy.label}
        accessibilityHint={gt("View context usage")}
        accessibilityRole="button"
        className="h-11 w-full justify-end"
        onPress={() => setOpen(true)}
      >
        <View className="h-[3px] w-full overflow-hidden rounded-full bg-foreground-muted/20">
          <View
            className={cn(
              "h-full",
              percentage >= 90
                ? "bg-danger-foreground"
                : percentage >= 80
                  ? "bg-warning-foreground"
                  : "bg-foreground-muted",
            )}
            style={{ width: `${percentage}%` }}
          />
        </View>
      </Pressable>
      {open ? <ContextUsageDetails detail={copy.detail} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function ContextUsageDetails(props: { readonly detail: string; readonly onClose: () => void }) {
  const gt = useGT();
  return (
    <Sheet title={gt("Context window")} onClose={props.onClose}>
      <FitSheet header={null}>
        <AppText className="text-base text-foreground">{props.detail}</AppText>
        <AppText className="text-sm text-foreground-muted">
          {gt("Latest reported usage. Unsent text is not included.")}
        </AppText>
      </FitSheet>
    </Sheet>
  );
}
