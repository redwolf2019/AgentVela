import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";

export const UPDATE_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
const UPDATE_STARTUP_DELAY_MS = 15_000;

function waitForStorage<A>(read: () => A | PromiseLike<A>, signal?: AbortSignal) {
  return Effect.runPromise(
    Effect.promise(() => Promise.resolve().then(read)).pipe(Effect.timeout("5 seconds")),
    { signal },
  );
}

export class UpdateCheckLoop {
  private timer: Fiber.Fiber<void> | undefined;
  private controller: AbortController | null = null;
  private active = false;
  private nextCheck: number;
  private readonly check: (signal: AbortSignal) => Promise<unknown>;
  private readonly now: () => number;

  constructor(check: (signal: AbortSignal) => Promise<unknown>, active = true, now = Date.now) {
    this.check = check;
    this.now = now;
    this.nextCheck = now() + UPDATE_STARTUP_DELAY_MS;
    this.setActive(active);
  }

  setActive(active: boolean) {
    this.active = active;
    if (this.timer) Effect.runFork(Fiber.interrupt(this.timer));
    if (!active && this.controller) {
      this.nextCheck = this.now();
      this.controller.abort();
    }
    if (active && !this.controller) this.schedule();
  }

  reschedule(delay: number) {
    this.nextCheck = this.now() + Math.max(0, delay);
    if (!this.active || this.controller) return;
    if (this.timer) Effect.runFork(Fiber.interrupt(this.timer));
    this.schedule();
  }

  private schedule() {
    this.timer = Effect.runFork(
      Effect.sleep(Math.max(0, this.nextCheck - this.now())).pipe(
        Effect.andThen(Effect.promise(() => this.run())),
      ),
    );
  }

  private async run() {
    if (!this.active) return;
    const controller = new AbortController();
    this.controller = controller;
    this.nextCheck = this.now() + UPDATE_CHECK_INTERVAL_MS;
    try {
      await this.check(controller.signal);
    } catch (error) {
      if (!controller.signal.aborted)
        Effect.runFork(Effect.logWarning("Automatic update check failed", { error }));
    } finally {
      this.controller = null;
      if (this.active) this.schedule();
    }
  }
}

export class UpdateReminderLedger {
  private pending: Promise<unknown> = Promise.resolve();
  private readonly memory = new Map<string, number>();
  private readonly now = Date.now;
  private readonly storage: {
    readonly getItem: (key: string) => string | null | Promise<string | null>;
    readonly setItem: (key: string, value: string) => unknown;
  };

  constructor(storage: {
    readonly getItem: (key: string) => string | null | Promise<string | null>;
    readonly setItem: (key: string, value: string) => unknown;
  }) {
    this.storage = storage;
  }

  notify(
    ids: readonly string[],
    signal: AbortSignal,
    present: (ids: readonly string[]) => readonly string[],
    now = this.now(),
  ): Promise<void> {
    const next = () => this.notifyDue(ids, signal, present, now);
    const result = this.pending.then(next, next);
    this.pending = result;
    return result;
  }

  nextDelay(ids: readonly string[], now = this.now()) {
    return Math.min(
      UPDATE_CHECK_INTERVAL_MS,
      ...ids.map((id) => {
        const remaining = (this.memory.get(id) ?? now) + UPDATE_CHECK_INTERVAL_MS - now;
        return remaining > 0 ? remaining : UPDATE_CHECK_INTERVAL_MS;
      }),
    );
  }

  private async notifyDue(
    ids: readonly string[],
    signal: AbortSignal,
    present: (ids: readonly string[]) => readonly string[],
    now: number,
  ) {
    const due: string[] = [];
    for (const id of new Set(ids)) {
      if (signal.aborted) break;
      const key = `agentvela.update-reminder.${encodeURIComponent(id)}`;
      let previous = this.memory.get(id);
      try {
        const raw = await waitForStorage(() => this.storage.getItem(key), signal);
        const saved = raw === null ? NaN : Number(raw);
        if (Number.isFinite(saved) && saved <= now && (previous === undefined || saved > previous))
          previous = saved;
      } catch (error) {
        if (!signal.aborted)
          Effect.runFork(Effect.logWarning("Could not read update reminder time", { error }));
      }
      if (signal.aborted) break;
      if (previous !== undefined && Number.isFinite(previous) && previous <= now)
        this.memory.set(id, previous);
      if (previous !== undefined && now >= previous && now - previous < UPDATE_CHECK_INTERVAL_MS)
        continue;
      due.push(id);
    }
    if (signal.aborted || due.length === 0) return;
    for (const id of present(due)) {
      this.memory.set(id, now);
      try {
        await waitForStorage(() =>
          this.storage.setItem(`agentvela.update-reminder.${encodeURIComponent(id)}`, String(now)),
        );
      } catch (error) {
        Effect.runFork(Effect.logWarning("Could not save update reminder time", { error }));
      }
    }
  }
}
