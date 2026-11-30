import { useGT, useLocale, useMessages } from "gt-react";
import { deriveContextWindowDisplay } from "@t3tools/client-runtime/state/context-window";
import { contextWindowCopy } from "@t3tools/client-runtime/state/context-window-copy";
import type { ModelSelection, ScopedThreadRef } from "@t3tools/contracts";

import { useQuietThreadProjection } from "../../state/entities";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../ui/popover";
import { ComposerControl } from "./ComposerControl";

export function ComposerContextUsage(props: {
  readonly threadRef: ScopedThreadRef | null;
  readonly selection: ModelSelection;
}) {
  const thread = useQuietThreadProjection(props.threadRef);
  const gt = useGT();
  const locale = useLocale();
  const messages = useMessages();
  const display = deriveContextWindowDisplay(thread?.projection ?? null, props.selection);
  const copy = contextWindowCopy(display, locale, messages);
  return (
    <div className="flex min-h-8 items-center justify-end px-2 pointer-coarse:min-h-11">
      <Popover>
        <PopoverTrigger render={<ComposerControl size="xs" />}>
          <span className="tabular-nums">{copy.label}</span>
        </PopoverTrigger>
        <PopoverPopup side="top" width="sm" touchBackdrop>
          <div className="flex flex-col gap-3">
            <PopoverTitle>{gt("Context window")}</PopoverTitle>
            <p className="text-sm tabular-nums">{copy.detail}</p>
            <p className="text-xs text-muted-foreground">
              {gt("Latest reported usage. Unsent text is not included.")}
            </p>
          </div>
        </PopoverPopup>
      </Popover>
    </div>
  );
}
