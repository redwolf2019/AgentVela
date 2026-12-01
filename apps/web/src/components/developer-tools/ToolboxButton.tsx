import { useGT } from "gt-react";
import { WrenchIcon } from "lucide-react";
import { Button } from "../ui/button";
import { useToolbox } from "./toolboxStore";

export function ToolboxButton() {
  const gt = useGT();
  const open = useToolbox((state) => state.open);
  return (
    <Button
      size="sm"
      variant={open ? "secondary" : "ghost"}
      aria-expanded={open}
      aria-controls={open ? "developer-toolbox" : undefined}
      onClick={() => useToolbox.setState({ open: !open })}
    >
      <WrenchIcon size={15} aria-hidden />
      {gt("Tools")}
    </Button>
  );
}
