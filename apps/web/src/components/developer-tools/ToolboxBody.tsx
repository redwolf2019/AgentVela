import { CodecTool, UuidTool } from "./ConversionTools";
import { CronTool } from "./CronTool";
import { PasswordTool } from "./PasswordTool";
import { TimestampTool } from "./TimestampTool";
import { TextDiffTool } from "./TextDiffTool";
import type { Tool } from "./toolboxStore";

export default function ToolboxBody({ tool }: { tool: Tool }) {
  switch (tool) {
    case "base64":
    case "json":
    case "url":
      return <CodecTool tool={tool} />;
    case "timestamp":
      return <TimestampTool />;
    case "cron":
      return <CronTool />;
    case "uuid":
      return <UuidTool />;
    case "diff":
      return <TextDiffTool />;
    case "password":
      return <PasswordTool />;
  }
}
