import { expect, it, vi } from "vite-plus/test";
import { UpdateCheckLoop, UpdateReminderLedger, UPDATE_CHECK_INTERVAL_MS } from "./updateChecks.ts";

it("checks at startup and six-hour boundaries, pauses while inactive, and catches up once", async () => {
  vi.useFakeTimers();
  try {
    const check = vi.fn(async () => {});
    const loop = new UpdateCheckLoop(check);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(check).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(4 * 60 * 60 * 1000);
    expect(check).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2 * 60 * 60 * 1000);
    expect(check).toHaveBeenCalledTimes(2);
    loop.setActive(false);
    await vi.advanceTimersByTimeAsync(2 * UPDATE_CHECK_INTERVAL_MS);
    expect(check).toHaveBeenCalledTimes(2);
    loop.setActive(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(check).toHaveBeenCalledTimes(3);
    loop.setActive(false);
    await vi.advanceTimersByTimeAsync(UPDATE_CHECK_INTERVAL_MS);
    expect(check).toHaveBeenCalledTimes(3);
  } finally {
    vi.useRealTimers();
  }
});

it("cancels an in-flight check when backgrounded and retries it on return without overlap", async () => {
  vi.useFakeTimers();
  try {
    const signals: AbortSignal[] = [];
    const loop = new UpdateCheckLoop(
      (signal) =>
        new Promise<void>((resolve) => {
          signals.push(signal);
          signal.addEventListener("abort", () => resolve(), { once: true });
        }),
    );
    await vi.advanceTimersByTimeAsync(15_000);
    loop.setActive(false);
    expect(signals[0]?.aborted).toBe(true);
    loop.setActive(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(signals).toHaveLength(2);
    loop.setActive(false);
    expect(signals[1]?.aborted).toBe(true);
  } finally {
    vi.useRealTimers();
  }
});

it("persists per-object reminders across restarts and serializes concurrent claims", async () => {
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  };
  const signal = new AbortController().signal;
  const first = new UpdateReminderLedger(storage);
  const shown: string[][] = [];
  const present = (ids: readonly string[]) => {
    shown.push([...ids]);
    return ids;
  };
  await Promise.all([
    first.notify(["client", "server:a", "server:a"], signal, present, 1_000),
    first.notify(["client", "server:b"], signal, present, 1_000),
  ]);
  expect(shown).toEqual([["client", "server:a"], ["server:b"]]);
  const restarted = new UpdateReminderLedger(storage);
  await restarted.notify(["client", "server:a"], signal, present, 2_000);
  expect(shown).toHaveLength(2);
  await restarted.notify(["client", "server:a"], signal, present, 1_000 + UPDATE_CHECK_INTERVAL_MS);
  expect(shown.at(-1)).toEqual(["client", "server:a"]);
  await first.notify(["client"], signal, present, 1_000 + UPDATE_CHECK_INTERVAL_MS + 300_000);
  expect(shown).toHaveLength(3);
});

it("ignores corrupt or future reminder times and does not claim after cancellation", async () => {
  const storage = { getItem: () => "invalid", setItem: vi.fn() };
  const controller = new AbortController();
  const ledger = new UpdateReminderLedger(storage);
  const present = vi.fn((ids: readonly string[]) => ids);
  await ledger.notify(["client"], controller.signal, present, 1_000);
  await ledger.notify(["client"], controller.signal, present, 500);
  controller.abort();
  await ledger.notify(["other"], controller.signal, present, 2_000);
  expect(present).toHaveBeenCalledTimes(2);
  expect(storage.setItem).toHaveBeenCalledTimes(2);
});

it("does not postpone a reminder that could not be presented", async () => {
  const storage = { getItem: () => null, setItem: vi.fn() };
  const ledger = new UpdateReminderLedger(storage);
  const signal = new AbortController().signal;
  await ledger.notify(["client"], signal, () => [], 1_000);
  expect(storage.setItem).not.toHaveBeenCalled();
  const present = vi.fn((ids: readonly string[]) => ids);
  await ledger.notify(["client"], signal, present, 2_000);
  expect(present).toHaveBeenCalledWith(["client"]);
});

it("releases cancelled storage reads so later reminders can proceed", async () => {
  let entered!: () => void;
  const reading = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const storage = {
    getItem: vi
      .fn()
      .mockImplementationOnce(() => {
        entered();
        return new Promise<string | null>(() => {});
      })
      .mockResolvedValue(null),
    setItem: vi.fn(),
  };
  const ledger = new UpdateReminderLedger(storage);
  const controller = new AbortController();
  const present = vi.fn((ids: readonly string[]) => ids);
  const pending = ledger.notify(["client"], controller.signal, present, 1_000);
  await reading;
  controller.abort();
  await pending;
  await ledger.notify(["client"], new AbortController().signal, present, 2_000);
  expect(present).toHaveBeenCalledOnce();
});
