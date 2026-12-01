import {
  AuthOrchestrationReadScope,
  AuthEnvironmentMaintainScope,
  sessionGrantsScope,
} from "@t3tools/contracts";
import { serverReleaseTarget } from "@t3tools/client-runtime/release-notifications";
import { runAtomCommand, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { Atom } from "effect/reactivity";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { environmentPresentations } from "../state/presentation";
import { environmentSession } from "../state/session";
import { serverEnvironment } from "../state/server";
import { isDesktopLocalConnectionTarget } from "../connection/desktopLocal";

export const serverUpdateTargetsAtom = Atom.make((get) =>
  [...get(environmentPresentations.presentationsAtom)].flatMap(([environmentId, environment]) => {
    const session = get(environmentSession.sessionStateValueAtom(environmentId));
    const config = environment.serverConfig;
    if (
      !environment.entry.enabled ||
      environment.connection.phase !== "connected" ||
      !config ||
      !session?.authenticated ||
      !sessionGrantsScope(session, AuthOrchestrationReadScope) ||
      environment.entry.target._tag === "PrimaryConnectionTarget" ||
      isDesktopLocalConnectionTarget(environment.entry.target)
    )
      return [];
    const target = serverReleaseTarget(
      config,
      environment.entry.target.label,
      async (signal) => {
        const result = await runAtomCommand(
          appAtomRegistry,
          serverEnvironment.checkForServerUpdate,
          { environmentId, input: { force: false } },
          { signal, reportFailure: false, reportDefect: false },
        );
        if (result._tag === "Failure") throw squashAtomCommandFailure(result);
        return result.value.latestVersion;
      },
      sessionGrantsScope(session, AuthEnvironmentMaintainScope),
    );
    return target ? [target] : [];
  }),
);
