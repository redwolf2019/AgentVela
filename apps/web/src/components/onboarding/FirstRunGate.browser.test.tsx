import { RegistryContext } from "@effect/atom-react";
import { EnvironmentId, type ServerConfig } from "@t3tools/contracts";
import { Atom, AtomRegistry } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";

import { act, fakeTimers, render } from "../../../test/render";

const mockState = vi.hoisted(() => ({
  hydrationStatus: "pending" as "pending" | "ready" | "failed" | "retrying",
  onboardingCompletedAt: null as string | null,
  navigate: vi.fn<(...args: unknown[]) => Promise<void>>(async () => undefined),
  ensureHydrated: vi.fn(async () => undefined),
  bootstrapped: true,
  catalogReady: true,
  serverConfig: null as ServerConfig | null,
  serverWelcome: null as { readonly bootstrapStatus: "pending" | "complete" } | null,
}));

vi.mock("@tanstack/react-router", async (original) => {
  const actual = await original<typeof import("@tanstack/react-router")>();
  return {
    ...actual,
    useLocation: () => true,
    useNavigate: () => mockState.navigate,
  };
});

vi.mock("../../hooks/useSettings", () => ({
  ensureClientSettingsHydrated: () => mockState.ensureHydrated(),
  useClientSettings: (selector: (s: { onboardingCompletedAt: string | null }) => unknown) =>
    selector({ onboardingCompletedAt: mockState.onboardingCompletedAt }),
  useClientSettingsHydrationStatus: () => mockState.hydrationStatus,
}));

vi.mock("../../connection/catalog", () => ({
  environmentCatalog: {
    catalogValueAtom: Atom.make(() => ({ isReady: mockState.catalogReady })),
  },
}));

vi.mock("../../state/projects", () => ({
  environmentProjects: {
    projectsAtom: Atom.make(() => []),
  },
}));

vi.mock("../../state/threads", () => ({
  environmentThreadShells: {
    threadShellsAtom: Atom.make(() => []),
  },
}));

vi.mock("../../state/server", () => ({
  primaryServerConfigAtom: Atom.make(() => mockState.serverConfig),
  primaryServerWelcomeAtom: Atom.make(() => mockState.serverWelcome),
}));

vi.mock("../../state/shell", () => ({
  allEnvironmentShellsBootstrappedAtom: Atom.make(() => mockState.bootstrapped),
  environmentShell: {
    stateValueAtom: () => Atom.make(() => ({ status: "live" })),
  },
}));

import { FirstRunGate } from "./FirstRunGate";

function useMockGateState(): Disposable {
  return {
    [Symbol.dispose]() {
      mockState.hydrationStatus = "pending";
      mockState.onboardingCompletedAt = null;
      mockState.navigate.mockReset();
      mockState.navigate.mockResolvedValue(undefined);
      mockState.ensureHydrated.mockReset();
      mockState.bootstrapped = true;
      mockState.catalogReady = true;
      mockState.serverConfig = null;
      mockState.serverWelcome = null;
    },
  };
}

describe("FirstRunGate recovery", () => {
  it("shows Reload (not dead Retry) when settings hydration hangs past timeout", async () => {
    using _state = useMockGateState();
    using _timers = fakeTimers();
    mockState.hydrationStatus = "pending";
    const registry = AtomRegistry.make();
    await using screen = await render(
      <RegistryContext.Provider value={registry}>
        <FirstRunGate enabled hostedStatic={false}>
          <div>App Content</div>
        </FirstRunGate>
      </RegistryContext.Provider>,
      { router: false },
    );

    expect(screen.container.textContent).toBe("");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4_000);
    });

    await expect.element(screen.getByText("Could not read settings")).toBeInTheDocument();
    await expect.element(screen.getByRole("button", { name: "Reload" })).toBeInTheDocument();
    expect(screen.container.textContent).not.toContain("Retry");
  });

  it("shows connection recovery UI if navigating to /welcome rejects", async () => {
    using _state = useMockGateState();
    mockState.hydrationStatus = "ready";
    mockState.serverConfig = {
      cwd: "/tmp/workspace",
      environment: { environmentId: EnvironmentId.make("env-1") },
    } as unknown as ServerConfig;
    mockState.serverWelcome = { bootstrapStatus: "complete" };
    mockState.navigate.mockRejectedValueOnce(new Error("navigation failed"));
    const registry = AtomRegistry.make();

    await using screen = await render(
      <RegistryContext.Provider value={registry}>
        <FirstRunGate enabled hostedStatic={false}>
          <div>App Content</div>
        </FirstRunGate>
      </RegistryContext.Provider>,
      { router: false },
    );

    await expect.element(screen.getByText("Still connecting")).toBeInTheDocument();
    await expect.element(screen.getByRole("button", { name: "Reload" })).toBeInTheDocument();
    expect(mockState.navigate).toHaveBeenCalledWith({ to: "/welcome", replace: true });
  });
});
