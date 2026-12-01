import "../../index.css";
import { RegistryContext } from "@effect/atom-react";
import { EnvironmentId, type HostResourcesSnapshot } from "@t3tools/contracts";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import { ThreadHostMetrics } from "./ThreadHostMetrics";

const state = vi.hoisted(() => ({
  snapshots: new Map<string, HostResourcesSnapshot>(),
  active: new Set<string>(),
  allowed: true,
  connected: true,
}));
vi.mock("../../state/environments", () => ({
  useEnvironment: (environmentId: string | null) => ({
    label: environmentId ?? "",
    connection: { phase: state.connected ? "connected" : "offline" },
  }),
}));
vi.mock(import("../../state/session"), async (original) => ({
  ...(await original()),
  useEnvironmentScope: () => state.allowed,
}));
vi.mock(import("../../state/hostMetrics"), () => {
  const atoms = Atom.family((environmentId: string) =>
    Atom.make((get) => {
      state.active.add(environmentId);
      get.addFinalizer(() => state.active.delete(environmentId));
      const snapshot = state.snapshots.get(environmentId);
      if (!snapshot) throw new Error("Missing host fixture");
      return AsyncResult.success(snapshot);
    }).pipe(Atom.setIdleTTL(0)),
  );
  return { hostMetricsQuery: (target: { environmentId: string }) => atoms(target.environmentId) };
});

function snapshot(hostname: string): HostResourcesSnapshot {
  return {
    sampledAt: 1000,
    cpuUtilization: 0.25,
    cpuCount: 8,
    totalMemoryBytes: 1024 ** 3,
    availableMemoryBytes: 512 * 1024 ** 2,
    metrics: {
      hostname,
      platform: "linux",
      projectDiskId: "data",
      networkStatus: "ready",
      collectorStatus: "ready",
      network: { receivedBytesPerSecond: 2048, transmittedBytesPerSecond: 1024 },
      diskTotal: { totalBytes: 3000, availableBytes: 1400 },
      disks: [
        {
          id: "root",
          mountPoints: ["/"],
          totalBytes: 1000,
          availableBytes: 400,
        },
        {
          id: "data",
          mountPoints: ["/mnt/data"],
          totalBytes: 2000,
          availableBytes: 1000,
        },
      ],
    },
  };
}

function setup() {
  state.active.clear();
  state.snapshots.clear();
  state.snapshots.set("local", snapshot("local-host"));
  const remote = snapshot("remote-host");
  state.snapshots.set("remote", {
    ...remote,
    metrics: { ...remote.metrics!, network: null, networkStatus: "unavailable" },
  });
  state.allowed = true;
  state.connected = true;
  const registry = AtomRegistry.make();
  return { registry, [Symbol.dispose]: () => registry.dispose() };
}

it("opens the disk list, switches hosts and releases sampling while hidden", async () => {
  using fixtures = setup();
  using _focus = vi.spyOn(document, "hasFocus").mockReturnValue(true);
  const view = (environmentId: string) => (
    <RegistryContext value={fixtures.registry}>
      <div className="w-72">
        <ThreadHostMetrics
          key={environmentId}
          environmentId={EnvironmentId.make(environmentId)}
          cwd="/work"
        />
      </div>
    </RegistryContext>
  );
  await using screen = await render(view("local"));
  await expect.element(screen.getByText("local · local-host")).toBeVisible();
  await expect.element(screen.getByText("1.56 KB / 2.93 KB used", { exact: true })).toBeVisible();
  await expect.element(screen.getByText("Busy", { exact: true })).not.toBeInTheDocument();
  await screen.getByRole("button", { name: "View all disks" }).click();
  await expect.element(page.getByText("/mnt/data", { exact: true })).toBeVisible();
  await expect.element(page.getByText("600 B / 1000 B used", { exact: true })).toBeVisible();
  await expect.element(page.getByText("Busy", { exact: true })).not.toBeInTheDocument();
  expect(
    page
      .getByText("/mnt/data", { exact: true })
      .element()
      .compareDocumentPosition(page.getByText("/", { exact: true }).element()) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).not.toBe(0);
  await userEvent.keyboard("{Escape}");
  await expect.element(page.getByText("Mounted volumes", { exact: true })).not.toBeInTheDocument();
  await screen.rerender(view("remote"));
  await expect.element(screen.getByText("remote · remote-host")).toBeVisible();
  await expect.element(screen.getByText("local · local-host")).not.toBeInTheDocument();
  await screen.getByText("N/A", { exact: true }).first().hover();
  await vi.waitFor(() =>
    expect(
      document.querySelector('[data-slot="tooltip-popup"]:not([data-ending-style])')?.textContent,
    ).toContain("Network speed is unavailable"),
  );
  using visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  document.dispatchEvent(new Event("visibilitychange"));
  await expect
    .element(screen.getByText("Updates paused while this panel is in the background."))
    .toBeVisible();
  await vi.waitFor(() => expect(state.active.size).toBe(0));
  visibility.mockReturnValue("visible");
  document.dispatchEvent(new Event("visibilitychange"));
  await expect.element(screen.getByText("remote · remote-host")).toBeVisible();
  await vi.waitFor(() => expect(state.active.has("remote")).toBe(true));
});

it("does not request metrics without diagnostics access and clears values on disconnect", async () => {
  using fixtures = setup();
  using _focus = vi.spyOn(document, "hasFocus").mockReturnValue(true);
  state.allowed = false;
  const view = () => (
    <RegistryContext value={fixtures.registry}>
      <div className="w-72">
        <ThreadHostMetrics environmentId={EnvironmentId.make("local")} cwd="/work" />
      </div>
    </RegistryContext>
  );
  await using screen = await render(view());
  await expect
    .element(screen.getByText("Host resources require diagnostics access."))
    .toBeVisible();
  expect(state.active.size).toBe(0);
  state.allowed = true;
  await screen.rerender(view());
  await expect.element(screen.getByText("local · local-host")).toBeVisible();
  state.connected = false;
  await screen.rerender(view());
  await expect.element(screen.getByText("Environment disconnected.")).toBeVisible();
  await expect.element(screen.getByText("25%", { exact: true })).not.toBeInTheDocument();
});
