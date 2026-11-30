import { GIT_HISTORY_METHODS, type EnvironmentId, type GitHistoryTarget } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import type { EnvironmentRegistry } from "../connection/registry.ts";
import { createEnvironmentRpcCommand, createEnvironmentRpcQueryAtomFamily } from "./runtime.ts";

export function createGitHistoryAtoms<R, E>(runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>) {
  const revisions = Atom.family((_key: string) => Atom.make(0));
  const revision = (target: GitHistoryTarget & { environmentId: EnvironmentId }) =>
    revisions(JSON.stringify([target.environmentId, target.cwd]));
  const refreshTrigger = (target: { environmentId: EnvironmentId; input: GitHistoryTarget }) =>
    revision({ ...target.input, environmentId: target.environmentId });
  return {
    revision,
    repository: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "git-history:repository",
      tag: GIT_HISTORY_METHODS.repository,
      idleTtlMs: 0,
      refreshTrigger,
    }),
    log: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "git-history:log",
      tag: GIT_HISTORY_METHODS.log,
      idleTtlMs: 0,
      refreshTrigger,
    }),
    detail: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "git-history:detail",
      tag: GIT_HISTORY_METHODS.detail,
      idleTtlMs: 0,
      refreshTrigger,
    }),
    diff: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "git-history:diff",
      tag: GIT_HISTORY_METHODS.diff,
      idleTtlMs: 0,
      refreshTrigger,
    }),
    fetch: createEnvironmentRpcCommand(runtime, {
      label: "git-history:fetch",
      tag: GIT_HISTORY_METHODS.fetch,
      concurrency: {
        mode: "singleFlight",
        key: (target) =>
          JSON.stringify([target.environmentId, target.input.cwd, target.input.remote]),
      },
    }),
  };
}
