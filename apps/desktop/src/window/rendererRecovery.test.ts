import * as NodeEvents from "node:events";
import { assert, describe, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import * as TestClock from "effect/testing/TestClock";
import type * as Electron from "electron";
import { vi } from "vite-plus/test";

import { installRendererLoadRecovery, renderDesktopErrorHtml } from "./rendererRecovery.ts";

function makeFakeWindow() {
  const wc = new NodeEvents.EventEmitter();
  const loadURL = vi.fn<(url: string) => Promise<void>>(() => Promise.resolve());
  let destroyed = false;
  const window = {
    isDestroyed: () => destroyed,
    setDestroyed: (value: boolean) => {
      destroyed = value;
    },
    loadURL,
    webContents: Object.assign(wc, {
      getURL: () => "agentvela-dev://app/",
    }),
  };
  return {
    window: window as unknown as Electron.BrowserWindow,
    webContents: wc,
    loadURL,
    setDestroyed: window.setDestroyed,
  };
}

describe("rendererRecovery", () => {
  it("includes a strict CSP meta tag and escapes HTML in fallback documents", () => {
    const html = renderDesktopErrorHtml({
      title: "Load <failed>",
      description: 'Could not open "app"',
      detail: "<script>alert(1)</script>",
      actionHref: "agentvela://app/",
      actionLabel: "Reload",
    });
    assert.include(
      html,
      `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">`,
    );
    assert.notInclude(html, "<script>");
    assert.include(html, "&lt;script&gt;alert(1)&lt;/script&gt;");
  });

  it.effect(
    "loads a fallback page and reveals after loadURL settles on non-retried failure while ignoring ERR_ABORTED",
    () =>
      Effect.gen(function* () {
        const fake = makeFakeWindow();
        const revealed = yield* Deferred.make<void>();
        let resolveFallbackLoad!: () => void;
        fake.loadURL.mockImplementation(
          () =>
            new Promise<void>((resolve) => {
              resolveFallbackLoad = resolve;
            }),
        );
        let revealCalls = 0;
        yield* installRendererLoadRecovery({
          window: fake.window,
          applicationUrl: "agentvela://app/",
          isDevelopment: false,
          platform: "linux",
          isQuitting: Effect.succeed(false),
          isSameOrigin: (url) => url.startsWith("agentvela://app"),
          syncMacosWindowButtons: () => {},
          onFallbackLoaded: () => {
            revealCalls += 1;
            Deferred.doneUnsafe(revealed, Effect.void);
          },
          logWarning: () => Effect.void,
        });

        fake.webContents.emit("did-fail-load", {}, -3, "ERR_ABORTED", "agentvela://app/", true);
        assert.equal(fake.loadURL.mock.calls.length, 0);

        fake.webContents.emit(
          "did-fail-load",
          {},
          -6,
          "ERR_FILE_NOT_FOUND",
          "agentvela://app/",
          true,
        );
        yield* Effect.promise(() => Promise.resolve());
        assert.equal(fake.loadURL.mock.calls.length, 1);
        const loadedUrl = fake.loadURL.mock.calls[0]?.[0] ?? "";
        assert.isTrue(loadedUrl.startsWith("data:text/html;charset=utf-8,"));
        assert.include(decodeURIComponent(loadedUrl), "ERR_FILE_NOT_FOUND");
        assert.equal(revealCalls, 0);

        resolveFallbackLoad();
        yield* Deferred.await(revealed);
        assert.equal(revealCalls, 1);
      }),
  );

  it.effect(
    "does not flash the fallback page when a second retryable dev load error arrives during a queued retry",
    () =>
      Effect.gen(function* () {
        const fake = makeFakeWindow();
        let revealCalls = 0;
        const recovery = yield* installRendererLoadRecovery({
          window: fake.window,
          applicationUrl: "agentvela-dev://app/",
          isDevelopment: true,
          platform: "linux",
          isQuitting: Effect.succeed(false),
          isSameOrigin: (url) => url.startsWith("agentvela-dev://app"),
          syncMacosWindowButtons: () => {},
          onFallbackLoaded: () => {
            revealCalls += 1;
          },
          logWarning: () => Effect.void,
        });

        fake.webContents.emit(
          "did-fail-load",
          {},
          -102,
          "ERR_CONNECTION_REFUSED",
          "agentvela-dev://app/",
          true,
        );
        fake.webContents.emit(
          "did-fail-load",
          {},
          -104,
          "ERR_CONNECTION_FAILED",
          "agentvela-dev://app/",
          true,
        );
        yield* Effect.promise(() => Promise.resolve());
        assert.equal(fake.loadURL.mock.calls.length, 0);
        assert.equal(revealCalls, 0);

        yield* TestClock.adjust(100);
        assert.deepEqual(fake.loadURL.mock.calls, [["agentvela-dev://app/"]]);
        recovery.clearDevelopmentLoadRetry();
      }),
  );

  it.effect(
    "loads fallback on non-recoverable crash when running, and skips all reloads/fallbacks when quitting",
    () =>
      Effect.gen(function* () {
        const fake = makeFakeWindow();
        const quitting = yield* Ref.make(false);
        const revealed = yield* Deferred.make<void>();
        let revealCalls = 0;
        yield* installRendererLoadRecovery({
          window: fake.window,
          applicationUrl: "agentvela://app/",
          isDevelopment: false,
          platform: "linux",
          isQuitting: Ref.get(quitting),
          isSameOrigin: (url) => url.startsWith("agentvela://app"),
          syncMacosWindowButtons: () => {},
          onFallbackLoaded: () => {
            revealCalls += 1;
            Deferred.doneUnsafe(revealed, Effect.void);
          },
          logWarning: () => Effect.void,
        });

        fake.webContents.emit(
          "render-process-gone",
          {},
          { reason: "integrity-failure", exitCode: 13 },
        );
        yield* Deferred.await(revealed);
        assert.equal(fake.loadURL.mock.calls.length, 1);
        assert.include(
          decodeURIComponent(fake.loadURL.mock.calls[0]?.[0] ?? ""),
          "integrity-failure",
        );
        assert.equal(revealCalls, 1);

        yield* Ref.set(quitting, true);
        fake.webContents.emit("render-process-gone", {}, { reason: "killed", exitCode: 9 });
        fake.webContents.emit("render-process-gone", {}, { reason: "launch-failed", exitCode: 1 });
        fake.webContents.emit(
          "did-fail-load",
          {},
          -6,
          "ERR_FILE_NOT_FOUND",
          "agentvela://app/",
          true,
        );
        yield* TestClock.adjust(1_000);
        yield* Effect.promise(() => Promise.resolve());
        assert.equal(fake.loadURL.mock.calls.length, 1);
      }),
  );
});
