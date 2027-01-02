import { assert, describe, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { beforeEach, vi } from "vite-plus/test";

const mocked = vi.hoisted(() => ({
  resolveEditorCommand: vi.fn(),
}));

vi.mock("@t3tools/shared/editor", () => ({
  resolveEditorCommand: mocked.resolveEditorCommand,
}));

import * as ElectronShell from "./ElectronShell.ts";
import { openRemoteEditor, zedSchemeForCommandPath } from "./openRemoteEditor.ts";

interface RecordedSpawn {
  readonly command: string;
  readonly args: ReadonlyArray<string>;
  readonly env?: Record<string, unknown>;
}

const makeTestLayer = (input: {
  readonly platform?: NodeJS.Platform;
  readonly env?: NodeJS.ProcessEnv;
  readonly spawnSucceeds?: boolean;
  readonly openExternalResult?: boolean;
}) => {
  const spawns: Array<RecordedSpawn> = [];
  const externalUrls: Array<unknown> = [];

  const spawner = ChildProcessSpawner.make((command) => {
    if (ChildProcess.isStandardCommand(command)) {
      spawns.push({
        command: command.command,
        args: command.args.map(String),
        ...(command.options.env ? { env: { ...command.options.env } } : {}),
      });
    }
    if (input.spawnSucceeds === false) {
      return Effect.fail(new Error("spawn failed") as never);
    }
    return Effect.succeed(
      ChildProcessSpawner.makeHandle({
        pid: ChildProcessSpawner.ProcessId(42),
        exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(0)),
        exitStatus: Effect.succeed({ _tag: "Exited", code: ChildProcessSpawner.ExitCode(0) }),
        isRunning: Effect.succeed(false),
        kill: () => Effect.void,
        unref: Effect.succeed(Effect.void),
        stdin: Sink.drain,
        stdout: Stream.empty,
        stderr: Stream.empty,
        all: Stream.empty,
        getInputFd: () => Sink.drain,
        getOutputFd: () => Stream.empty,
      }),
    );
  });

  const shell = ElectronShell.ElectronShell.of({
    openExternal: (url) => {
      externalUrls.push(url);
      return Effect.succeed(input.openExternalResult ?? true);
    },
    openPath: () => Effect.succeed(""),
    openSystemSettings: () => Effect.succeed(true),
    copyText: () => Effect.void,
    showItemInFolder: () => Effect.void,
  });

  const layer = Layer.mergeAll(
    Layer.succeed(ElectronShell.ElectronShell, shell),
    Layer.succeed(ChildProcessSpawner.ChildProcessSpawner, spawner),
    Layer.succeed(HostProcess.Platform, input.platform ?? "linux"),
    Layer.succeed(HostProcess.Environment, input.env ?? {}),
    FileSystem.layerNoop({}),
    Path.layer,
  );

  return { layer, spawns, externalUrls };
};

describe("zedSchemeForCommandPath", () => {
  it("matches the nearest Zed install channel segment", () => {
    assert.equal(zedSchemeForCommandPath("/Applications/Zed.app/Contents/MacOS/cli"), "zed");
    assert.equal(
      zedSchemeForCommandPath("/Applications/Zed Preview.app/Contents/MacOS/cli"),
      "zed-preview",
    );
    assert.equal(
      zedSchemeForCommandPath("/Applications/Zed Nightly.app/Contents/MacOS/cli"),
      "zed-nightly",
    );
    assert.equal(zedSchemeForCommandPath("/usr/bin/zed-preview"), "zed-preview");
    assert.equal(
      zedSchemeForCommandPath("C:\\Program Files\\Zed Preview\\bin\\zed.exe"),
      "zed-preview",
    );
    assert.equal(zedSchemeForCommandPath("/opt/zed-nightly/bin/zed"), "zed-nightly");
    assert.equal(
      zedSchemeForCommandPath("/Users/zedpreview/Applications/Zed.app/Contents/MacOS/cli"),
      "zed",
    );
    assert.equal(zedSchemeForCommandPath(undefined), "zed");
  });
});

describe("openRemoteEditor", () => {
  beforeEach(() => {
    mocked.resolveEditorCommand.mockReset();
  });

  it.effect("delegates non-Zed editors directly to ElectronShell.openExternal", () =>
    Effect.gen(function* () {
      const { layer, spawns, externalUrls } = makeTestLayer({});
      const opened = yield* openRemoteEditor({
        editor: "vscode",
        host: "sol",
        username: "me",
        absolutePath: "/work/project/src/index.ts",
        isFile: true,
        line: 8,
        column: 2,
      }).pipe(Effect.provide(layer));

      assert.equal(opened, true);
      assert.equal(spawns.length, 0);
      assert.deepEqual(externalUrls, [
        "vscode://vscode-remote/ssh-remote+me%40sol/work/project/src/index.ts:8:2",
      ]);
    }),
  );

  it.effect(
    "launches Zed via the resolved local CLI with project root and strips AppImage env",
    () =>
      Effect.gen(function* () {
        mocked.resolveEditorCommand.mockReturnValue(
          Effect.succeedSome({ command: "/usr/bin/zeditor", baseArgs: [] }),
        );
        const { layer, spawns, externalUrls } = makeTestLayer({
          platform: "linux",
          env: {
            PATH: "/usr/bin",
            ELECTRON_RUN_AS_NODE: "1",
            APPIMAGE: "/tmp/T3.AppImage",
            LD_LIBRARY_PATH: "/tmp/.mount_t3/usr/lib",
          },
        });
        const opened = yield* openRemoteEditor({
          editor: "zed",
          host: "2001:db8::1",
          username: "me",
          port: 2222,
          absolutePath: "/work/project/src/index.ts",
          isFile: true,
          line: 12,
          column: 4,
          projectRoot: "/work/project",
        }).pipe(Effect.provide(layer));

        assert.equal(opened, true);
        assert.equal(externalUrls.length, 0);
        assert.equal(spawns.length, 1);
        assert.equal(spawns[0]!.command, "/usr/bin/zeditor");
        assert.deepEqual(spawns[0]!.args, [
          "ssh://me@[2001:db8::1]:2222/work/project",
          "ssh://me@[2001:db8::1]:2222/work/project/src/index.ts:12:4",
        ]);
        assert.equal(spawns[0]!.env?.ELECTRON_RUN_AS_NODE, undefined);
        assert.equal(spawns[0]!.env?.APPIMAGE, undefined);
      }),
  );

  it.effect("falls back to channel-matched zed-preview:// deep link when CLI spawn fails", () =>
    Effect.gen(function* () {
      mocked.resolveEditorCommand.mockReturnValue(
        Effect.succeedSome({
          command: "/Applications/Zed Preview.app/Contents/MacOS/cli",
          baseArgs: [],
        }),
      );
      const { layer, spawns, externalUrls } = makeTestLayer({
        platform: "darwin",
        spawnSucceeds: false,
      });
      const opened = yield* openRemoteEditor({
        editor: "zed",
        host: "sol",
        username: "me",
        port: 2222,
        absolutePath: "/work/project/src/index.ts",
        isFile: true,
        line: 5,
      }).pipe(Effect.provide(layer));

      assert.equal(opened, true);
      assert.equal(spawns.length, 1);
      assert.deepEqual(externalUrls, ["zed-preview://ssh/me@sol:2222/work/project/src/index.ts:5"]);
    }),
  );

  it.effect("falls back to zed:// deep link when no local Zed CLI is found", () =>
    Effect.gen(function* () {
      mocked.resolveEditorCommand.mockReturnValue(Effect.succeedNone);
      const { layer, spawns, externalUrls } = makeTestLayer({ openExternalResult: false });
      const opened = yield* openRemoteEditor({
        editor: "zed",
        host: "sol",
        absolutePath: "/work/project",
      }).pipe(Effect.provide(layer));

      assert.equal(opened, false);
      assert.equal(spawns.length, 0);
      assert.deepEqual(externalUrls, ["zed://ssh/sol/work/project"]);
    }),
  );

  it.effect("refuses CLI launch on unsafe Windows shim quotes in resolved args", () =>
    Effect.gen(function* () {
      mocked.resolveEditorCommand.mockReturnValue(
        Effect.succeedSome({ command: "C:\\Zed\\bin\\zed.exe", baseArgs: ['--flag="bad"'] }),
      );
      const { layer, spawns, externalUrls } = makeTestLayer({
        platform: "win32",
        openExternalResult: false,
      });
      const opened = yield* openRemoteEditor({
        editor: "zed",
        host: "sol",
        absolutePath: "D:\\repo\\app.ts",
      }).pipe(Effect.provide(layer));

      assert.equal(opened, false);
      assert.equal(spawns.length, 0);
      assert.deepEqual(externalUrls, ["zed://ssh/sol/D:/repo/app.ts"]);
    }),
  );

  it.effect("blocks SSH option injection and credential smuggling before CLI or URL fallback", () =>
    Effect.gen(function* () {
      mocked.resolveEditorCommand.mockReturnValue(
        Effect.succeedSome({ command: "/usr/bin/zeditor", baseArgs: [] }),
      );
      const { layer, spawns, externalUrls } = makeTestLayer({});
      const badHost = yield* openRemoteEditor({
        editor: "zed",
        host: "-oProxyCommand=id",
        absolutePath: "/work/project/app.ts",
      }).pipe(Effect.provide(layer));
      const badUser = yield* openRemoteEditor({
        editor: "zed",
        host: "sol",
        username: "user:secret",
        absolutePath: "/work/project/app.ts",
      }).pipe(Effect.provide(layer));

      assert.equal(badHost, false);
      assert.equal(badUser, false);
      assert.equal(spawns.length, 0);
      assert.equal(externalUrls.length, 0);
    }),
  );
});
