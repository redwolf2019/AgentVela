import { useGT, useLocale, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";
import { deriveContextWindowDisplay } from "@t3tools/client-runtime/state/context-window";
import { contextWindowCopy } from "@t3tools/client-runtime/state/context-window-copy";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";

import { ComposerInlineControl } from "../../components/ComposerToolbar";
import { AppText } from "../../components/ui/AppText";
import { FitSheet } from "../../components/ui/FitSheet";
import { Sheet } from "../../components/ui/Sheet";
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
  return (
    <View className="flex-row justify-end">
      <ComposerInlineControl
        label={copy.label}
        showChevron={false}
        accessibilityHint={gt("View context usage")}
        onPress={() => setOpen(true)}
      />
      {open ? (
        <Sheet title={gt("Context window")} onClose={() => setOpen(false)}>
          <FitSheet header={null}>
            <AppText className="text-base text-foreground">{copy.detail}</AppText>
            <AppText className="text-sm text-foreground-muted">
              {gt("Latest reported usage. Unsent text is not included.")}
            </AppText>
          </FitSheet>
        </Sheet>
      ) : null}
    </View>
  );
}
