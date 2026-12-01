import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { it } from "@effect/vitest";
import {
  DEFAULT_TERMINAL_ID,
  ThreadId,
  type TerminalEvent,
  type TerminalMetadataStreamEvent,
} from "@t3tools/contracts";
import type { PtyExitEvent } from "@t3tools/shared/PtyAdapter";
import { SpawnExecutableResolution } from "@t3tools/shared/shell";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import { expect } from "vite-plus/test";
import * as ProcessRunner from "../processRunner.ts";
import { makeWithOptions, type TerminalManager } from "./Manager.ts";

const node = Layer.mergeAll(NodeServices.layer, NodeCrypto.layer);
const services = Layer.mergeAll(node, ProcessRunner.layer.pipe(Layer.provide(node)));
type OpenInput = Parameters<TerminalManager["Service"]["open"]>[0];

const createManager = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const cwd = yield* fs.makeTempDirectoryScoped();
  const exitListeners = new Map<number, (event: PtyExitEvent) => void>();
  let nextPid = 9000;
  const manager = yield* makeWithOptions({
    logsDir: cwd,
    maxRetainedInactiveSessions: 2,
    processKillGraceMs: 0,
    ptyAdapter: {
      spawn: () =>
        Effect.sync(() => {
          const pid = nextPid++;
          return {
            pid,
            write: () => {},
            resize: () => {},
            kill: () => exitListeners.get(pid)?.({ exitCode: 0, signal: null }),
            onData: () => () => {},
            onExit: (listener: (event: PtyExitEvent) => void) => {
              exitListeners.set(pid, listener);
              return () => exitListeners.delete(pid);
            },
          };
        }),
    },
    foregroundProcessGroup: (pid) => Effect.succeed(pid),
  }).pipe(Effect.provideService(SpawnExecutableResolution, (command) => command));
  const input = (threadId: string) => ({
    cwd,
    threadId: ThreadId.make(threadId),
    terminalId: DEFAULT_TERMINAL_ID,
  });
  return { manager, input, exitListeners };
});

const createRemovalObserver = Effect.fn("TerminalMetadata.test.createRemovalObserver")(function* (
  first: ThreadId,
  second: ThreadId,
) {
  const gates = {
    firstExited: yield* Deferred.make<void>(),
    secondExited: yield* Deferred.make<void>(),
    removing: yield* Deferred.make<void>(),
    resume: yield* Deferred.make<void>(),
    closedSecond: yield* Deferred.make<void>(),
    reopened: yield* Deferred.make<void>(),
  };
  const delivery: string[] = [];
  const listener = (event: TerminalMetadataStreamEvent) =>
    Effect.gen(function* () {
      if (event.type === "upsert") {
        const { threadId, status, pid } = event.terminal;
        if (status === "exited" && threadId === first)
          yield* Deferred.succeed(gates.firstExited, undefined);
        if (status === "exited" && threadId === second)
          yield* Deferred.succeed(gates.secondExited, undefined);
        if (status === "running" && threadId === first && pid !== 9000) {
          delivery.push("reopened");
          yield* Deferred.succeed(gates.reopened, undefined);
        }
      }
      if (event.type !== "remove") return;
      if (event.threadId === first) {
        yield* Deferred.succeed(gates.removing, undefined);
        yield* Deferred.await(gates.resume);
        delivery.push("evicted");
      }
      if (event.threadId === second) delivery.push("closed");
    });
  const onTerminal = (event: TerminalEvent) =>
    event.type === "closed" && event.threadId === second
      ? Deferred.succeed(gates.closedSecond, undefined).pipe(Effect.andThen(Effect.never))
      : Effect.void;
  return { ...gates, delivery, listener, onTerminal };
});

const verifyCancelledClose = Effect.gen(function* () {
  const { manager, input, exitListeners } = yield* createManager;
  const first = input("first");
  const second = input("second");
  const third = input("third");
  const observer = yield* createRemovalObserver(first.threadId, second.threadId);
  yield* Effect.acquireRelease(manager.subscribe(observer.onTerminal), (unsubscribe) =>
    Effect.sync(unsubscribe),
  );
  yield* Effect.acquireRelease(manager.subscribeMetadata(observer.listener), (unsubscribe) =>
    Effect.sync(unsubscribe),
  );
  yield* manager.open(first);
  yield* manager.open(second);
  yield* manager.open(third);
  exitListeners.get(9000)!({ exitCode: 0, signal: null });
  yield* Deferred.await(observer.firstExited);
  exitListeners.get(9001)!({ exitCode: 0, signal: null });
  yield* Deferred.await(observer.secondExited);
  const evicting = yield* manager.close(third).pipe(Effect.forkChild({ startImmediately: true }));
  yield* Deferred.await(observer.removing);
  const closing = yield* manager.close(second).pipe(Effect.forkChild({ startImmediately: true }));
  yield* Deferred.await(observer.closedSecond);
  yield* Fiber.interrupt(closing);
  yield* Deferred.succeed(observer.resume, undefined);
  yield* Fiber.join(evicting);
  yield* manager.open(first);
  yield* Deferred.await(observer.reopened);
  expect(observer.delivery).toEqual(["evicted", "closed", "reopened"]);
});

const createRecoveryObserver = Effect.fn("TerminalMetadata.test.createRecoveryObserver")(function* (
  manager: TerminalManager["Service"],
  initial: OpenInput,
  marker: OpenInput,
  later: OpenInput,
) {
  const gates = {
    stalled: yield* Deferred.make<void>(),
    resume: yield* Deferred.make<void>(),
    observed: yield* Deferred.make<void>(),
    afterSnapshot: yield* Deferred.make<void>(),
  };
  const state = { snapshots: 0, ids: new Set<string>() };
  const listener = (event: TerminalMetadataStreamEvent) =>
    Effect.gen(function* () {
      if (event.type === "snapshot") {
        state.snapshots += 1;
        state.ids.clear();
        for (const terminal of event.terminals) state.ids.add(terminal.threadId);
        if (state.ids.has(marker.threadId)) {
          yield* manager.close(initial).pipe(Effect.orDie);
          yield* manager.open(later).pipe(Effect.orDie);
          yield* Deferred.succeed(gates.observed, undefined);
        }
      } else if (event.type === "upsert") {
        const { threadId } = event.terminal;
        state.ids.add(threadId);
        if (threadId === initial.threadId) {
          yield* Deferred.succeed(gates.stalled, undefined);
          yield* Deferred.await(gates.resume);
        }
        if (threadId === marker.threadId) yield* Deferred.succeed(gates.observed, undefined);
        if (threadId === later.threadId) yield* Deferred.succeed(gates.afterSnapshot, undefined);
      } else state.ids.delete(event.threadId);
    });
  return { ...gates, state, listener };
});

const verifyStalledFeed = Effect.gen(function* () {
  const { manager, input } = yield* createManager;
  const initial = input("initial");
  const churn = input("churn");
  const marker = input("marker");
  const later = input("later");
  const observer = yield* createRecoveryObserver(manager, initial, marker, later);
  yield* Effect.acquireRelease(manager.subscribeMetadata(observer.listener), (unsubscribe) =>
    Effect.sync(unsubscribe),
  );
  yield* manager.open(initial);
  yield* Deferred.await(observer.stalled);
  for (let index = 0; index < 160; index += 1) {
    yield* manager.open(churn);
    yield* manager.close(churn);
  }
  yield* manager.open(marker);
  yield* Deferred.succeed(observer.resume, undefined);
  yield* Deferred.await(observer.observed);
  expect(observer.state.snapshots).toBe(2);
  yield* Deferred.await(observer.afterSnapshot);
  expect([...observer.state.ids]).toEqual([marker.threadId, later.threadId]);
});

it.layer(services, { excludeTestServices: true })("terminal metadata", (it) => {
  it.effect("delivers both removals after a cancelled close", () => verifyCancelledClose);
  it.effect(
    "recovers a stalled metadata feed with a snapshot and later changes",
    () => verifyStalledFeed,
  );
});
