import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import type * as Electron from "electron";

const DEVELOPMENT_LOAD_RETRY_DELAYS_MS = [100, 250, 500, 1_000, 2_000] as const;
const RENDERER_RECOVERY_RELOAD_DELAY_MS = 500;
const RENDERER_RECOVERY_MAX_ATTEMPTS = 3;
const RENDERER_RECOVERY_WINDOW_MS = 60_000;
const ERR_ABORTED = -3;
const DEVELOPMENT_RETRYABLE_LOAD_ERROR_CODES = new Set([
  -2, -7, -9, -100, -101, -102, -104, -105, -106, -118, -324,
]);
const RECOVERABLE_RENDERER_GONE_REASONS = new Set<Electron.RenderProcessGoneDetails["reason"]>([
  "crashed",
  "oom",
  "killed",
  "abnormal-exit",
  "memory-eviction",
]);

export interface DesktopErrorPageOptions {
  readonly title: string;
  readonly description: string;
  readonly detail?: string;
  readonly actionHref: string;
  readonly actionLabel: string;
}

export const escapeHtml = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char] ?? char,
  );

export function renderDesktopErrorHtml(options: DesktopErrorPageOptions): string {
  const detailHtml = options.detail
    ? `<pre class="detail">${escapeHtml(options.detail)}</pre>`
    : "";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><meta name="color-scheme" content="light dark"><title>${escapeHtml(options.title)}</title><style>
:root{color-scheme:light dark;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif}
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#fff;color:#111;padding:24px;box-sizing:border-box}
@media(prefers-color-scheme:dark){body{background:#09090b;color:#f4f4f5}.desc,.detail{color:#a1a1aa}.action{background:#27272a;color:#fafafa;border-color:#3f3f46}}
.card{max-width:420px;text-align:center}.title{font-size:18px;font-weight:600;margin:0 0 8px}
.desc{font-size:14px;color:#52525b;margin:0 0 16px;line-height:1.5}
.detail{font-size:12px;color:#71717a;margin:0 0 20px;white-space:pre-wrap;word-break:break-word}
.action{display:inline-block;padding:8px 16px;border-radius:6px;border:1px solid #d4d4d8;background:#f4f4f5;color:#111;text-decoration:none;font-size:14px;font-weight:500}
</style></head><body><main class="card"><h1 class="title">${escapeHtml(options.title)}</h1><p class="desc">${escapeHtml(options.description)}</p>${detailHtml}<a class="action" href="${escapeHtml(options.actionHref)}">${escapeHtml(options.actionLabel)}</a></main></body></html>`;
}

function desktopErrorDataUrl(options: DesktopErrorPageOptions): string {
  return `data:text/html;charset=utf-8,${encodeURIComponent(renderDesktopErrorHtml(options))}`;
}

export interface InstallRendererLoadRecoveryInput {
  readonly window: Electron.BrowserWindow;
  readonly applicationUrl: string;
  readonly isDevelopment: boolean;
  readonly platform: NodeJS.Platform;
  readonly isQuitting: Effect.Effect<boolean>;
  readonly isSameOrigin: (navigationUrl: string) => boolean;
  readonly syncMacosWindowButtons: () => void;
  readonly onFallbackLoaded: () => void;
  readonly logWarning: (
    message: string,
    annotations?: Record<string, unknown>,
  ) => Effect.Effect<void>;
}

interface RecoveryRuntime {
  readonly runFork: <A, E>(effect: Effect.Effect<A, E>) => Fiber.Fiber<A, E>;
  readonly runPromise: <A, E>(effect: Effect.Effect<A, E>) => Promise<A>;
}

function nextRendererReloadDelayMs(timestamps: readonly number[], now: number): number {
  const oldestAttempt =
    timestamps.length >= RENDERER_RECOVERY_MAX_ATTEMPTS
      ? timestamps[timestamps.length - RENDERER_RECOVERY_MAX_ATTEMPTS]
      : undefined;
  return oldestAttempt === undefined
    ? RENDERER_RECOVERY_RELOAD_DELAY_MS
    : Math.max(
        RENDERER_RECOVERY_RELOAD_DELAY_MS,
        oldestAttempt + RENDERER_RECOVERY_WINDOW_MS - now,
      );
}

function makeDevelopmentLoadRetry(
  window: Electron.BrowserWindow,
  runFork: RecoveryRuntime["runFork"],
  loadApplication: () => void,
) {
  let retryIndex = 0;
  let retryFiber: Fiber.Fiber<void, never> | undefined;

  const clear = () => {
    if (retryFiber === undefined) return;
    const fiber = retryFiber;
    retryFiber = undefined;
    runFork(Fiber.interrupt(fiber));
  };
  const reset = () => {
    clear();
    retryIndex = 0;
  };
  const schedule = () => {
    if (retryFiber !== undefined || window.isDestroyed()) return undefined;
    const retryInMs =
      DEVELOPMENT_LOAD_RETRY_DELAYS_MS[
        Math.min(retryIndex, DEVELOPMENT_LOAD_RETRY_DELAYS_MS.length - 1)
      ] ?? 2_000;
    retryIndex += 1;
    retryFiber = runFork(
      Effect.sleep(retryInMs).pipe(
        Effect.andThen(
          Effect.sync(() => {
            retryFiber = undefined;
            loadApplication();
          }),
        ),
      ),
    );
    return retryInMs;
  };
  return { clear, reset, schedule };
}

function installDidFailLoadHandler(
  input: InstallRendererLoadRecoveryInput,
  runtime: RecoveryRuntime,
  devRetry: ReturnType<typeof makeDevelopmentLoadRetry>,
  loadFallbackPage: (options: DesktopErrorPageOptions) => void,
) {
  input.window.webContents.on(
    "did-fail-load",
    (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
      if (!isMainFrame || errorCode === ERR_ABORTED) return;
      const retryable =
        input.isDevelopment &&
        DEVELOPMENT_RETRYABLE_LOAD_ERROR_CODES.has(errorCode) &&
        input.isSameOrigin(validatedURL);
      const retryInMs = retryable ? devRetry.schedule() : undefined;
      runtime.runFork(
        Effect.gen(function* () {
          yield* input.logWarning("main window failed to load", {
            errorCode,
            errorDescription,
            url: validatedURL,
            ...(retryInMs === undefined ? {} : { retryInMs }),
          });
          if (retryable || validatedURL.startsWith("data:") || (yield* input.isQuitting)) return;
          loadFallbackPage({
            title: "Could not load AgentVela",
            description: "The interface failed to load. Try reloading the window.",
            detail: `${errorDescription} (${errorCode})`,
            actionHref: input.applicationUrl,
            actionLabel: "Reload",
          });
        }),
      );
    },
  );
}

function installRenderProcessGoneHandler(
  input: InstallRendererLoadRecoveryInput,
  runtime: RecoveryRuntime,
  loadApplication: () => void,
  loadFallbackPage: (options: DesktopErrorPageOptions) => void,
) {
  let recoveryTimestamps: number[] = [];
  let pendingReloadFiber: Fiber.Fiber<void, never> | undefined;

  const clear = () => {
    if (pendingReloadFiber === undefined) return;
    const fiber = pendingReloadFiber;
    pendingReloadFiber = undefined;
    runtime.runFork(Fiber.interrupt(fiber));
  };

  input.window.webContents.on("render-process-gone", (_event, details) => {
    const recoverable = RECOVERABLE_RENDERER_GONE_REASONS.has(details.reason);
    const fiber = runtime.runFork(
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis;
        const quitting = yield* input.isQuitting;
        recoveryTimestamps = recoveryTimestamps.filter(
          (timestamp) => now - timestamp < RENDERER_RECOVERY_WINDOW_MS,
        );
        const shouldRecover = recoverable && !quitting && !input.window.isDestroyed();
        // Past the budget, wait for the oldest attempt to leave the window instead of
        // giving up, so a crash loop backs off but never leaves the window blank.
        const reloadInMs = nextRendererReloadDelayMs(recoveryTimestamps, now);
        yield* input.logWarning("main window render process gone", {
          reason: details.reason,
          exitCode: details.exitCode,
          recovering: shouldRecover,
          ...(shouldRecover ? { reloadInMs } : {}),
        });
        if (shouldRecover) {
          recoveryTimestamps.push(now + reloadInMs);
          yield* Effect.sleep(reloadInMs);
          if (!(yield* input.isQuitting)) loadApplication();
          return;
        }
        if (details.reason !== "clean-exit" && !quitting) {
          loadFallbackPage({
            title: "Renderer stopped unexpectedly",
            description: "The window process stopped and could not restart automatically.",
            detail: `${details.reason} (exit ${details.exitCode})`,
            actionHref: input.applicationUrl,
            actionLabel: "Reload",
          });
        }
      }),
    );
    pendingReloadFiber = fiber;
  });

  return clear;
}

export const installRendererLoadRecovery = Effect.fn("desktop.window.installRendererLoadRecovery")(
  function* (input: InstallRendererLoadRecoveryInput) {
    const context = yield* Effect.context<never>();
    const runtime: RecoveryRuntime = {
      runFork: Effect.runForkWith(context),
      runPromise: Effect.runPromiseWith(context),
    };
    const { window, applicationUrl, isDevelopment, platform } = input;
    const loadApplication = () => {
      if (!window.isDestroyed()) void window.loadURL(applicationUrl).catch(() => undefined);
    };
    const devRetry = makeDevelopmentLoadRetry(window, runtime.runFork, loadApplication);
    const loadFallbackPage = (options: DesktopErrorPageOptions) => {
      if (window.isDestroyed()) return;
      devRetry.clear();
      void window
        .loadURL(desktopErrorDataUrl(options))
        .catch(() => undefined)
        .finally(input.onFallbackLoaded);
    };

    window.webContents.on("did-finish-load", () => {
      if (isDevelopment && !input.isSameOrigin(window.webContents.getURL())) return;
      devRetry.reset();
      if (platform === "darwin") input.syncMacosWindowButtons();
    });
    installDidFailLoadHandler(input, runtime, devRetry, loadFallbackPage);
    const clearRenderRecovery = installRenderProcessGoneHandler(
      input,
      runtime,
      loadApplication,
      loadFallbackPage,
    );
    window.webContents.on("preload-error", (_event, preloadPath, error) => {
      void runtime.runPromise(
        input.logWarning("main window preload failed", { preloadPath, message: error.message }),
      );
    });
    window.webContents.on("unresponsive", () => {
      void runtime.runPromise(input.logWarning("main window became unresponsive"));
    });

    return {
      loadApplication,
      clearDevelopmentLoadRetry: () => {
        devRetry.clear();
        clearRenderRecovery();
      },
    };
  },
);
