import { expect, it, vi } from "vite-plus/test";
import { ReleaseNotifications, type ReleaseCheckTarget } from "./releaseNotifications.ts";
import { UpdateReminderLedger, UPDATE_CHECK_INTERVAL_MS } from "./updateChecks.ts";

function fixture() {
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  };
  const present = vi.fn(
    (_group: "client" | "server", _targets: readonly ReleaseCheckTarget[]) => true,
  );
  const controller = new ReleaseNotifications(new UpdateReminderLedger(storage), present);
  const target = (id: string): ReleaseCheckTarget => ({
    id,
    group: id === "client" ? "client" : "server",
    label: id,
    currentVersion: "1.0.0",
    latestVersion: null,
    source: "stable",
    check: vi.fn(async () => "2.0.0"),
  });
  return { controller, present, target, storage };
}

it("groups all servers into one notice, reminds after six hours, and retains offers after failure", async () => {
  vi.useFakeTimers();
  const { controller, present, target } = fixture();
  try {
    const targets = [target("client"), target("server:a"), target("server:b")];
    controller.sync([...targets, targets[1]!]);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(present.mock.calls.map(([group]) => group)).toEqual(["client", "server"]);
    expect(present.mock.calls[1]?.[1]).toHaveLength(2);
    controller.sync(
      targets.map((entry) => ({
        ...entry,
        check: async () => {
          throw new Error("offline");
        },
      })),
    );
    await vi.advanceTimersByTimeAsync(UPDATE_CHECK_INTERVAL_MS - 1);
    expect(present).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(present).toHaveBeenCalledTimes(4);
    expect(present.mock.calls[3]?.[1]).toHaveLength(2);
  } finally {
    controller.setActive(false);
    vi.useRealTimers();
  }
});

it("checks a newly connected server without postponing existing schedules", async () => {
  vi.useFakeTimers();
  const { controller, present, target } = fixture();
  try {
    const a = target("server:a");
    const b = target("server:b");
    controller.sync([a]);
    await vi.advanceTimersByTimeAsync(15_000);
    await vi.advanceTimersByTimeAsync(60 * 60 * 1000);
    controller.sync([a, b]);
    await vi.advanceTimersByTimeAsync(0);
    expect(a.check).toHaveBeenCalledOnce();
    expect(b.check).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(5 * 60 * 60 * 1000);
    expect(a.check).toHaveBeenCalledTimes(2);
    expect(b.check).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(60 * 60 * 1000);
    expect(b.check).toHaveBeenCalledTimes(2);
    expect(present.mock.calls.map(([, targets]) => targets.map((entry) => entry.id))).toEqual([
      ["server:a"],
      ["server:b"],
      ["server:a"],
      ["server:b"],
    ]);
  } finally {
    controller.setActive(false);
    vi.useRealTimers();
  }
});

it("does not repeat persisted reminders after restart and removes offline targets", async () => {
  vi.useFakeTimers();
  const { controller, present, target, storage } = fixture();
  const restarted = new ReleaseNotifications(new UpdateReminderLedger(storage), present);
  try {
    const client = target("client");
    controller.sync([client]);
    await vi.advanceTimersByTimeAsync(15_000);
    controller.setActive(false);
    restarted.sync([client]);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(present).toHaveBeenCalledOnce();
    restarted.sync([]);
    await vi.advanceTimersByTimeAsync(UPDATE_CHECK_INTERVAL_MS);
    expect(present).toHaveBeenCalledOnce();
  } finally {
    controller.setActive(false);
    restarted.setActive(false);
    vi.useRealTimers();
  }
});

it("checks a server connected while an earlier request is in flight", async () => {
  vi.useFakeTimers();
  const { controller, target } = fixture();
  const pending = Promise.withResolvers<string>();
  try {
    const a = { ...target("server:a"), check: () => pending.promise };
    const b = target("server:b");
    controller.sync([a]);
    await vi.advanceTimersByTimeAsync(15_000);
    controller.sync([a, b]);
    pending.resolve("2.0.0");
    await vi.advanceTimersByTimeAsync(1);
    expect(b.check).toHaveBeenCalledOnce();
  } finally {
    pending.resolve("2.0.0");
    controller.setActive(false);
    vi.useRealTimers();
  }
});

it("waits for focus when a reminder cannot be presented and never spins at zero delay", async () => {
  vi.useFakeTimers();
  const { controller, present, target } = fixture();
  try {
    controller.sync([target("client")]);
    await vi.advanceTimersByTimeAsync(15_000);
    present.mockReturnValue(false);
    await vi.advanceTimersByTimeAsync(UPDATE_CHECK_INTERVAL_MS);
    expect(present).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(present).toHaveBeenCalledTimes(2);
    present.mockReturnValue(true);
    controller.refreshNotices();
    await vi.advanceTimersByTimeAsync(0);
    expect(present).toHaveBeenCalledTimes(3);
  } finally {
    controller.setActive(false);
    vi.useRealTimers();
  }
});

it("accepts a completed native check without postponing it behind an unfinished result", async () => {
  vi.useFakeTimers();
  const { controller, present, target } = fixture();
  const completed = Promise.withResolvers<string | null>();
  try {
    const client = { ...target("client"), check: vi.fn(() => completed.promise) };
    controller.sync([client]);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(present).not.toHaveBeenCalled();
    controller.sync([{ ...client, latestVersion: "2.0.0" }]);
    completed.resolve(null);
    await vi.advanceTimersByTimeAsync(1);
    expect(present).toHaveBeenCalledOnce();
    expect(client.check).toHaveBeenCalledOnce();
    controller.sync([
      {
        ...client,
        latestVersion: "2.0.0",
        source: "other",
        check: async () => {
          throw new Error("offline");
        },
      },
    ]);
    await vi.advanceTimersByTimeAsync(UPDATE_CHECK_INTERVAL_MS);
    expect(present).toHaveBeenCalledOnce();
  } finally {
    completed.resolve(null);
    controller.setActive(false);
    vi.useRealTimers();
  }
});

it("does not trust a server push left over from the previous feed", async () => {
  vi.useFakeTimers();
  const { controller, present, target } = fixture();
  const pending = Promise.withResolvers<string>();
  try {
    const original = { ...target("server:a"), check: () => pending.promise };
    controller.sync([original]);
    await vi.advanceTimersByTimeAsync(15_000);
    const changed = {
      ...original,
      source: "mirror-b",
      check: async () => {
        throw new Error("offline");
      },
    };
    controller.sync([changed]);
    controller.sync([{ ...changed, latestVersion: "2.0.0" }]);
    pending.resolve("2.0.0");
    await vi.advanceTimersByTimeAsync(1);
    expect(present).not.toHaveBeenCalled();
    controller.sync([{ ...changed, check: async () => "1.5.0" }]);
    await vi.advanceTimersByTimeAsync(UPDATE_CHECK_INTERVAL_MS);
    expect(present).toHaveBeenCalledOnce();
    expect(present.mock.calls[0]?.[1][0]?.latestVersion).toBe("1.5.0");
  } finally {
    pending.resolve("2.0.0");
    controller.setActive(false);
    vi.useRealTimers();
  }
});

it("revalidates a target after waiting for reminder storage", async () => {
  vi.useFakeTimers();
  const storageRead = Promise.withResolvers<string | null>();
  const entered = Promise.withResolvers<void>();
  const present = vi.fn(() => true);
  const setItem = vi.fn();
  const controller = new ReleaseNotifications(
    new UpdateReminderLedger({
      getItem: () => {
        entered.resolve();
        return storageRead.promise;
      },
      setItem,
    }),
    present,
  );
  try {
    controller.sync([
      {
        id: "server:a",
        group: "server",
        label: "A",
        currentVersion: "1.0.0",
        latestVersion: null,
        source: "a",
        check: async () => "2.0.0",
      },
    ]);
    await vi.advanceTimersByTimeAsync(15_000);
    await entered.promise;
    controller.sync([]);
    storageRead.resolve(null);
    await vi.advanceTimersByTimeAsync(1);
    expect(present).not.toHaveBeenCalled();
    expect(setItem).not.toHaveBeenCalled();
  } finally {
    storageRead.resolve(null);
    controller.setActive(false);
    vi.useRealTimers();
  }
});
