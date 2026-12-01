import { CodecTool, TimeTool, UuidTool } from "./ConversionTools";
import { PasswordTool } from "./PasswordTool";
import { TextDiffTool } from "./TextDiffTool";
import type { Tool } from "./toolboxStore";

export default function ToolboxBody({ tool }: { tool: Tool }) {
  switch (tool) {
    case "base64":
    case "json":
    case "url":
      return <CodecTool tool={tool} />;
    case "timestamp":
    case "cron":
      return <TimeTool tool={tool} />;
    case "uuid":
      return <UuidTool />;
    case "diff":
      return <TextDiffTool />;
    case "password":
      return <PasswordTool />;
  }
}
