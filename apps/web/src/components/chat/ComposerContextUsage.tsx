import { useGT, useLocale, useMessages } from "gt-react";
import { deriveContextWindowDisplay } from "@t3tools/client-runtime/state/context-window";
import { contextWindowCopy } from "@t3tools/client-runtime/state/context-window-copy";
import type { ModelSelection, ScopedThreadRef } from "@t3tools/contracts";

import { cn } from "../../lib/utils";
import { useQuietThreadProjection } from "../../state/entities";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../ui/popover";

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
  const percentage = display.usage?.usedPercentage ?? 0;
  return (
    <div data-composer-context-usage="" className="relative z-10 w-full">
      <Popover>
        <PopoverTrigger
          render={<button type="button" />}
          aria-label={copy.label}
          className="group flex h-6 w-full cursor-pointer items-end px-(--radius-2xl) outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring pointer-coarse:h-11"
        >
          <ContextUsageBar percentage={percentage} />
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

function ContextUsageBar({ percentage }: { readonly percentage: number }) {
  return (
    <>
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 inset-x-(--chat-composer-drawer-inset) -z-1 hidden bg-(--chat-composer-glass-surface)/(--glass-opacity) backdrop-blur-(--glass-blur) backdrop-saturate-(--glass-saturation) group-has-data-[composer-banner-surface=attached]/composer-surface:block"
      />
      <span
        aria-hidden="true"
        className="h-[3px] w-full overflow-hidden rounded-full bg-muted-foreground/30 group-hover:bg-muted-foreground/40 dark:bg-muted-foreground/20"
      >
        <span
          className={cn(
            "block h-full",
            percentage >= 90 ? "bg-error" : percentage >= 80 ? "bg-warning" : "bg-muted-foreground",
          )}
          style={{ width: `${percentage}%` }}
        />
      </span>
    </>
  );
}
