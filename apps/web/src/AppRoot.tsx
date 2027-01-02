import { HistoryWindowsHost } from "./components/git-history/HistoryWindowsHost";
import { RouterProvider } from "@tanstack/react-router";

import { ElectronBrowserHost } from "./browser/ElectronBrowserHost";
import { QuitHoldOverlay } from "./components/QuitHoldOverlay";
import { RenderErrorBoundary } from "./components/RenderErrorBoundary";
import { Spinner } from "./components/ui/spinner";
import { I18nProvider } from "./i18n/I18nProvider";
import { AppAtomRegistryProvider } from "./rpc/atomRegistry";
import type { AppRouter } from "./router";

const ROOT_CRASH_TITLE = "Something went wrong";
const ROOT_CRASH_DESCRIPTION = "An unexpected error occurred while rendering the application.";
const ROOT_CRASH_RELOAD = "Reload app";

function RootCrashFallback() {
  return (
    <main className="flex h-dvh min-h-0 flex-col items-center justify-center gap-3 bg-background p-6 text-center text-foreground">
      <h1 className="text-lg font-semibold">{ROOT_CRASH_TITLE}</h1>
      <p className="max-w-sm text-sm text-muted-foreground">{ROOT_CRASH_DESCRIPTION}</p>
      <button
        type="button"
        onClick={() => window.location.reload()}
        className="mt-2 rounded-md border border-border bg-secondary px-4 py-2 text-sm font-medium text-secondary-foreground hover:bg-secondary/80"
      >
        {ROOT_CRASH_RELOAD}
      </button>
    </main>
  );
}

function RoutePendingFallback() {
  return (
    <main className="flex h-dvh min-h-0 flex-1 items-center justify-center bg-background">
      <Spinner size="lg" tone="muted" />
    </main>
  );
}

// Keep webviews outside the router but inside its atom registry so route changes preserve them.
export function AppRoot({ router }: { readonly router: AppRouter }) {
  return (
    <RenderErrorBoundary
      fallback={<RootCrashFallback />}
      onError={(error) => console.error("Unhandled root render error.", error)}
    >
      <I18nProvider>
        <AppAtomRegistryProvider>
          <RouterProvider
            router={router}
            defaultPendingComponent={RoutePendingFallback}
            defaultPendingMs={300}
          />
          <RenderErrorBoundary fallback={null}>
            <ElectronBrowserHost />
          </RenderErrorBoundary>
          <RenderErrorBoundary fallback={null}>
            <QuitHoldOverlay />
          </RenderErrorBoundary>
          <RenderErrorBoundary fallback={null}>
            <HistoryWindowsHost />
          </RenderErrorBoundary>
        </AppAtomRegistryProvider>
      </I18nProvider>
    </RenderErrorBoundary>
  );
}
