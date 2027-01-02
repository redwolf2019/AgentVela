import {
  buildRemoteOpenUrl,
  buildZedSshCliTargets,
  EDITORS,
  isSafeRemoteSshAuthority,
  type DesktopOpenRemoteEditorInput,
  type ZedRemoteScheme,
} from "@t3tools/contracts";
import { stripAppImageRuntimeEnv } from "@t3tools/shared/appImageRuntimeEnv";
import { resolveEditorCommand } from "@t3tools/shared/editor";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { resolveCommandPath, resolveSpawnCommand } from "@t3tools/shared/shell";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import * as ElectronShell from "./ElectronShell.ts";

const UNSAFE_CLI_ARG_CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
const WINDOWS_SHIM_UNSAFE_ARG_PATTERN = /[\u0000-\u001f\u007f"]/;

function schemeFromSegment(segment: string | undefined): ZedRemoteScheme | undefined {
  if (segment === undefined) return undefined;
  if (segment.includes("preview")) return "zed-preview";
  if (segment.includes("nightly")) return "zed-nightly";
  return undefined;
}

export function zedSchemeForCommandPath(commandPath: string | undefined): ZedRemoteScheme {
  if (!commandPath) return "zed";
  const segments = commandPath
    .split(/[\\/]/)
    .filter((segment) => segment.length > 0)
    .map((segment) => segment.toLowerCase());
  const fromBasename = schemeFromSegment(segments.at(-1));
  if (fromBasename !== undefined) return fromBasename;
  const parentZedFolder = segments.slice(0, -1).findLast((segment) => segment.includes("zed"));
  return schemeFromSegment(parentZedFolder) ?? "zed";
}

function hasUnsafeCliArgs(args: ReadonlyArray<string>, platform: NodeJS.Platform): boolean {
  const pattern =
    platform === "win32" ? WINDOWS_SHIM_UNSAFE_ARG_PATTERN : UNSAFE_CLI_ARG_CONTROL_CHARS;
  return args.some((arg) => pattern.test(arg));
}

const spawnDetachedZedCli = Effect.fn("desktop.openRemoteEditor.spawnDetachedZedCli")(
  function* (command: string, args: ReadonlyArray<string>) {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const platform = yield* HostProcess.Platform;
    const env = yield* HostProcess.Environment;
    if (hasUnsafeCliArgs(args, platform)) {
      return false;
    }
    // Inherited ELECTRON_RUN_AS_NODE would make Electron apps exit; AppImage vars break system binaries.
    const { ELECTRON_RUN_AS_NODE: _runAsNode, ...cleanEnv } = env;
    const spawnEnv = platform === "linux" ? stripAppImageRuntimeEnv(cleanEnv) : cleanEnv;
    const resolved = yield* resolveSpawnCommand(command, args, { env: spawnEnv });
    const handle = yield* spawner.spawn(
      ChildProcess.make(resolved.command, resolved.args, {
        detached: true,
        shell: resolved.shell,
        stdin: "ignore",
        stdout: "ignore",
        stderr: "ignore",
        env: spawnEnv,
        extendEnv: false,
      }),
    );
    yield* Effect.asVoid(handle.unref);
    return true;
  },
  Effect.scoped,
  Effect.catchCause(() => Effect.succeed(false)),
);

const resolveZedFallbackScheme = Effect.fn("desktop.openRemoteEditor.resolveZedFallbackScheme")(
  function* (commandPath: string | undefined, env: NodeJS.ProcessEnv) {
    if (commandPath === undefined) return "zed" as const;
    if (commandPath.includes("/") || commandPath.includes("\\")) {
      return zedSchemeForCommandPath(commandPath);
    }
    const resolved = yield* resolveCommandPath(commandPath, env).pipe(
      Effect.orElseSucceed(() => null),
    );
    return zedSchemeForCommandPath(resolved ?? commandPath);
  },
);

export const openRemoteEditor = Effect.fn("desktop.openRemoteEditor")(function* (
  input: DesktopOpenRemoteEditorInput,
) {
  if (!isSafeRemoteSshAuthority(input.host, input.username)) {
    return false;
  }
  const shell = yield* ElectronShell.ElectronShell;
  if (input.editor !== "zed") {
    const url = buildRemoteOpenUrl(input);
    return url === undefined ? false : yield* shell.openExternal(url);
  }

  const env = yield* HostProcess.Environment;
  const zedEditor = EDITORS.find((candidate) => candidate.id === "zed");
  const resolvedCli = zedEditor ? yield* resolveEditorCommand(zedEditor, env) : Option.none();

  if (Option.isSome(resolvedCli)) {
    const targets = buildZedSshCliTargets(input);
    if (targets === undefined) return false;
    const launched = yield* spawnDetachedZedCli(resolvedCli.value.command, [
      ...resolvedCli.value.baseArgs,
      ...targets,
    ]);
    if (launched) return true;
  }

  const zedScheme = yield* resolveZedFallbackScheme(
    Option.isSome(resolvedCli) ? resolvedCli.value.command : undefined,
    env,
  );
  const fallbackUrl = buildRemoteOpenUrl({ ...input, zedScheme });
  return fallbackUrl === undefined ? false : yield* shell.openExternal(fallbackUrl);
});
