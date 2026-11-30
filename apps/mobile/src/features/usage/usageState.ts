import { Atom } from "effect/reactivity";
import { createLocalUsageAtoms } from "@t3tools/client-runtime/state/localUsage";
import { createLocalUsageViewAtoms } from "@t3tools/client-runtime/state/localUsageView";
import { connectionAtomRuntime } from "../../connection/runtime";
import { environmentPresentations } from "../../state/presentation";

const usage = createLocalUsageAtoms(connectionAtomRuntime);
const environments = Atom.make((get) =>
  [...get(environmentPresentations.presentationsAtom)].map(([environmentId, value]) => ({
    environmentId,
    label: value.entry.target.label,
    connection: value.connection,
  })),
);

export function createUsageView() {
  return createLocalUsageViewAtoms(
    usage,
    environments,
    Date.now(),
    Intl.DateTimeFormat().resolvedOptions().timeZone,
  );
}
export type UsageView = ReturnType<typeof createUsageView>;
