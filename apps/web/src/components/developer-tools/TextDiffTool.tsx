import { parseDiffFromFile } from "@pierre/diffs";
import { useGT } from "gt-react";
import { useState } from "react";
import { useMediaQuery } from "~/hooks/useMediaQuery";
import { useRenderedAppearance } from "~/hooks/useTheme";
import { resolveDiffThemeName } from "~/lib/diffRendering";
import { StyledDiffCodeView } from "../diffs/StyledDiffCodeView";
import { Button } from "../ui/button";
import { TextField } from "./ToolFields";
import { useToolInput } from "./toolboxStore";

export default function TextDiffTool() {
  const gt = useGT();
  const [before, setBefore] = useToolInput("diff");
  const [after, setAfter] = useToolInput("revised");
  const [diff, setDiff] = useState<ReturnType<typeof compareText> | null>(null);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 pb-4 sm:px-6 sm:pb-6">
      <div className="grid min-h-36 flex-1 grid-rows-2 gap-3 sm:min-h-24 sm:grid-cols-2 sm:grid-rows-1">
        <TextField
          fill
          label={gt("Original text")}
          value={before}
          onChange={(text) => {
            setBefore(text);
            setDiff(null);
          }}
        />
        <TextField
          fill
          label={gt("Revised text")}
          value={after}
          onChange={(text) => {
            setAfter(text);
            setDiff(null);
          }}
        />
      </div>
      <div>
        <Button size="sm" onClick={() => setDiff(compareText(before, after))}>
          {gt("Compare")}
        </Button>
      </div>
      <DiffResult diff={diff} />
    </div>
  );
}

function compareText(before: string, after: string) {
  if ([before, after].some((text) => text.length > 65536 || text.split("\n").length > 1000))
    return "limit";
  if (before === after) return "equal";
  try {
    return parseDiffFromFile(
      { name: "text.txt", contents: before },
      { name: "text.txt", contents: after },
      { disableLineMatching: true },
      true,
    );
  } catch {
    return "invalid";
  }
}
function DiffResult({ diff }: { diff: ReturnType<typeof compareText> | null }) {
  const gt = useGT();
  const appearance = useRenderedAppearance();
  const wide = useMediaQuery("md");
  return (
    <>
      {diff === "invalid" && <p role="alert">{gt("Check the input and try again.")}</p>}
      {diff === "limit" && (
        <p role="alert">{gt("Use at most 1,000 lines and 65,536 characters per input.")}</p>
      )}
      {diff === "equal" && <p role="status">{gt("The texts are identical.")}</p>}
      {typeof diff === "object" && diff !== null && (
        <section
          aria-label={gt("Text diff")}
          className="min-h-32 min-w-0 flex-[2] overflow-hidden rounded-lg border"
        >
          <StyledDiffCodeView
            className="h-full"
            items={[{ type: "diff", id: "toolbox", fileDiff: diff }]}
            options={{
              theme: resolveDiffThemeName(appearance),
              themeType: appearance,
              diffStyle: wide ? "split" : "unified",
              lineDiffType: "none",
              disableFileHeader: true,
            }}
          />
        </section>
      )}
    </>
  );
}
