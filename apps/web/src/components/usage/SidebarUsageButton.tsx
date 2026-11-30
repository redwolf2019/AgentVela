import { useState } from "react";
import { useGT } from "gt-react";
import { ChartNoAxesColumnIcon } from "lucide-react";
import { SidebarMenuButton, SidebarMenuItem } from "../ui/sidebar";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { UsageDialog } from "./UsageDialog";

export function SidebarUsageButton() {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  return (
    <SidebarMenuItem className="shrink-0">
      <SharedTooltipTrigger
        label={gt("Usage")}
        render={
          <SidebarMenuButton aria-label={gt("Usage")} size="icon" onClick={() => setOpen(true)}>
            <ChartNoAxesColumnIcon />
          </SidebarMenuButton>
        }
      />
      {open ? <UsageDialog onClose={() => setOpen(false)} /> : null}
    </SidebarMenuItem>
  );
}
