import { cn } from "~/lib/utils";
import { useGT, useMessages } from "gt-react";
import { XIcon } from "lucide-react";
import { lazy, Suspense, useState } from "react";
import { Dialog, DialogHeader, DialogPopup, DialogTitle, DialogTrigger } from "../ui/dialog";
import { Button } from "../ui/button";
import { selectTool, toolLabels, useToolbox } from "./toolboxStore";

function closeTools() {
  document.querySelector<HTMLButtonElement>('[aria-controls="developer-toolbox"]')?.focus();
  useToolbox.setState({ open: false });
}

function focusSelectedTool(node: HTMLButtonElement | null) {
  node?.focus({ preventScroll: true });
}

const Body = lazy(() => import("./ToolboxBody"));
const DiffTool = lazy(() => import("./TextDiffTool"));

export function ToolboxPanel({ overlay }: { overlay: boolean }) {
  const gt = useGT();
  const open = useToolbox((state) => state.open);
  if (!open) return null;
  return (
    <aside
      id="developer-toolbox"
      onKeyDown={(event) => {
        if (
          event.key === "Escape" &&
          event.target instanceof Node &&
          event.currentTarget.contains(event.target)
        ) {
          event.stopPropagation();
          closeTools();
        }
      }}
      aria-label={gt("Developer tools")}
      className={cn(
        overlay && "absolute inset-y-0 right-0",
        "z-10 flex pt-(--workspace-topbar-height) h-full w-[min(38%,28rem)] min-w-64 shrink-0 flex-col border-l bg-background max-md:absolute max-md:inset-y-0 max-md:right-0 max-md:w-[min(100%,24rem)]",
      )}
    >
      <div className="flex h-(--workspace-topbar-height) shrink-0 items-center justify-between border-b px-3">
        <h2 className="text-sm font-semibold">{gt("Developer tools")}</h2>
        <Button variant="ghost" size="icon-sm" aria-label={gt("Close tools")} onClick={closeTools}>
          <XIcon />
        </Button>
      </div>
      <div className="grid min-h-0 content-start gap-4 overflow-y-auto p-4">
        <ToolPicker />
      </div>
    </aside>
  );
}

function ToolPicker() {
  const gt = useGT();
  const m = useMessages();
  const tool = useToolbox((state) => state.tool);
  const [diffOpen, setDiffOpen] = useState(false);
  return (
    <Dialog open={diffOpen} onOpenChange={setDiffOpen}>
      <div
        role="group"
        aria-label={gt("Select tool")}
        className="flex flex-wrap gap-1.5 border-b pb-4"
      >
        {(Object.keys(toolLabels) as (keyof typeof toolLabels)[]).map((key) =>
          key === "diff" ? (
            <DialogTrigger key={key} render={<Button size="sm" variant="outline" />}>
              {m(toolLabels.diff)}
            </DialogTrigger>
          ) : (
            <Button
              key={key}
              ref={tool === key ? focusSelectedTool : undefined}
              size="sm"
              variant={tool === key ? "secondary" : "outline"}
              aria-pressed={tool === key}
              onClick={() => selectTool(key)}
            >
              {m(toolLabels[key])}
            </Button>
          ),
        )}
      </div>
      <Suspense fallback={<span role="status">{gt("Loading…")}</span>}>
        {(!diffOpen || tool !== "password") && <Body key={tool} tool={tool} />}
      </Suspense>
      <TextDiffPopup />
    </Dialog>
  );
}

function TextDiffPopup() {
  const gt = useGT();
  return (
    <DialogPopup
      bottomStickOnMobile={false}
      className="h-[min(60rem,calc(100dvh-2rem))] max-w-[90rem] overflow-hidden"
    >
      <DialogHeader>
        <DialogTitle>{gt("Text diff")}</DialogTitle>
      </DialogHeader>
      <Suspense fallback={<span role="status">{gt("Loading…")}</span>}>
        <DiffTool />
      </Suspense>
    </DialogPopup>
  );
}
