import { type NavigationTab } from "./navigation-tab-order";
import { NativeStackScreenOptions } from "../../../native/StackHeader";
import { WorkflowsScreen } from "../../workflows/WorkflowsScreen";
import { UsageScreen } from "../../usage/UsageScreen";

export function WorkspaceExtraTab(props: {
  readonly tab: Extract<NavigationTab, "usage" | "workflows">;
}) {
  return (
    <>
      <NativeStackScreenOptions options={{ headerSearchBarOptions: undefined }} />
      {props.tab === "usage" ? <UsageScreen /> : <WorkflowsScreen />}
    </>
  );
}
