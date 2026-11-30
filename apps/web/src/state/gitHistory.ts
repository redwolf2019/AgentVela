import { createGitHistoryAtoms } from "@t3tools/client-runtime/state/vcs";
import { connectionAtomRuntime } from "~/connection/runtime";

export const gitHistory = createGitHistoryAtoms(connectionAtomRuntime);
