import type { EnvironmentId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";

vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));

import type { WorkspaceEnvironment } from "../../state/workspaceModel";
import { homeListFilterEnvironments } from "./home-list-filter-menu";

function environment(
  environmentId: string,
  environmentLabel: string,
  isEnabled: boolean,
): WorkspaceEnvironment {
  return {
    environmentId: environmentId as EnvironmentId,
    environmentLabel,
    displayUrl: "",
    isRelayManaged: false,
    isEnabled,
    connectionState: isEnabled ? "connected" : "available",
    connectionError: null,
    connectionErrorTraceId: null,
  };
}

it("offers only switched-on environments sorted by label with machine icons", () => {
  expect(
    homeListFilterEnvironments(
      [
        environment("env-studio", "Studio", true),
        environment("env-laptop", "Laptop", false),
        environment("env-desk", "Desk", true),
      ],
      new Map([["env-desk" as EnvironmentId, "desktop"]]),
    ),
  ).toEqual([
    {
      environmentId: "env-desk",
      label: "Desk",
      icon: "desktopcomputer",
      connectionState: "connected",
    },
    {
      environmentId: "env-studio",
      label: "Studio",
      icon: "server.rack",
      connectionState: "connected",
    },
  ]);
});
