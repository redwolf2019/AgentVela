import type { EnvironmentConnectionPhase } from "@t3tools/client-runtime/connection";
import type { EnvironmentConnectionSummary } from "@t3tools/client-runtime/state/presentation";
import type { EnvironmentId } from "@t3tools/contracts";
import { msg, useMessages } from "gt-react";

import { cn } from "~/lib/utils";
import { useEnvironmentMachines } from "../../state/environments";
import { connectionPhaseDotClassName } from "../ConnectionStatusDot";
import { EnvironmentMachineIcon } from "../EnvironmentMachineIcon";
import { CollapsibleSectionHeader } from "../ui/collapsible-section-header";

const CONNECTION_PHASE_LABEL: Record<EnvironmentConnectionPhase, string> = {
  available: msg("Not connected"),
  connected: msg("Connected"),
  connecting: msg("Connecting"),
  reconnecting: msg("Reconnecting"),
  offline: msg("Offline"),
  error: msg("Connection failed"),
  unsupported: msg("Unsupported"),
};

export function SidebarEnvironmentHeader(props: {
  environment: EnvironmentConnectionSummary;
  rowId: string;
  collapsed: boolean;
  activeCount: number;
  onToggle: (environmentId: EnvironmentId) => void;
}) {
  const m = useMessages();
  const { environment } = props;
  const machine = useEnvironmentMachines().get(environment.environmentId) ?? "server";
  const phase = environment.connectionState;
  return (
    <li data-testid="sidebar-environment" className="mx-0.5 mt-2 h-8 list-none first:mt-0">
      <CollapsibleSectionHeader
        data-sidebar-row={props.rowId}
        expanded={!props.collapsed}
        onClick={() => props.onToggle(environment.environmentId)}
        accessory={
          <span className="flex items-center gap-2 font-normal tabular-nums">
            <span className={cn("size-1.5 rounded-full", connectionPhaseDotClassName(phase))}>
              <span className="sr-only">{m(CONNECTION_PHASE_LABEL[phase])}</span>
            </span>
            {props.activeCount}
          </span>
        }
      >
        <EnvironmentMachineIcon
          aria-hidden
          kind={machine}
          className="me-1.5 inline size-3.5 align-[-3px]"
        />
        {environment.environmentLabel}
      </CollapsibleSectionHeader>
    </li>
  );
}
