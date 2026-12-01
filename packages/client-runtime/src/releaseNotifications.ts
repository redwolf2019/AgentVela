import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { ServerConfig } from "@t3tools/contracts";
import { isNewerStableVersion } from "@t3tools/shared/releaseManifest";
import { UpdateCheckLoop, UpdateReminderLedger, UPDATE_CHECK_INTERVAL_MS } from "./updateChecks.ts";

export type ReleaseCheckTarget = {
  readonly id: string;
  readonly group: "client" | "server";
  readonly label: string;
  readonly canMaintain?: boolean;
  readonly currentVersion: string;
  readonly latestVersion: string | null;
  readonly source: string;
  readonly check: (signal: AbortSignal) => Promise<string | null | undefined>;
};

class ReleaseCheckError extends Schema.TaggedError<ReleaseCheckError>()("ReleaseCheckError", {
  id: Schema.String,
  cause: Schema.Defect(),
}) {}

export function serverReleaseTarget(
  config: Pick<ServerConfig, "environment" | "settings" | "managedPolicy" | "updateState">,
  label: string,
  check: ReleaseCheckTarget["check"],
  canMaintain: boolean,
): ReleaseCheckTarget | null {
  if (
    config.environment.capabilities.releaseUpdateCheck !== true ||
    config.updateState?.enabled === false ||
    config.managedPolicy?.limits?.updates?.mode === "off"
  )
    return null;
  return {
    id: `server:${config.environment.environmentId}`,
    group: "server",
    label,
    canMaintain,
    currentVersion: config.environment.serverVersion,
    latestVersion: config.updateState?.latestVersion ?? null,
    source: JSON.stringify([
      config.settings.updateMirrorUrl,
      config.managedPolicy?.limits?.updates,
    ]),
    check,
  };
}

export class ReleaseNotifications {
  private targets = new Map<string, ReleaseCheckTarget>();
  private readonly attempted = new Map<string, number>();
  private readonly offers = new Map<string, string | null>();
  private readonly loop: UpdateCheckLoop;
  private started = false;
  private revision = 0;
  private readonly now = Date.now;
  private readonly ledger: UpdateReminderLedger;
  private readonly present: (
    group: "client" | "server",
    targets: readonly ReleaseCheckTarget[],
  ) => boolean;

  constructor(
    ledger: UpdateReminderLedger,
    present: (group: "client" | "server", targets: readonly ReleaseCheckTarget[]) => boolean,
    active = true,
  ) {
    this.ledger = ledger;
    this.present = present;
    this.loop = new UpdateCheckLoop((signal) => this.run(signal), active);
  }

  sync(targets: readonly ReleaseCheckTarget[]) {
    const next = new Map(targets.map((target) => [target.id, target]));
    let changed = false;
    for (const [id, target] of next) {
      const previous = this.targets.get(id);
      if (
        !previous ||
        previous.currentVersion !== target.currentVersion ||
        previous.source !== target.source
      ) {
        changed = true;
        this.attempted.delete(id);
        this.offers.set(id, null);
      } else if (target.group === "client" && previous.latestVersion !== target.latestVersion) {
        this.offers.set(id, target.latestVersion);
        changed = true;
      }
    }
    for (const id of this.targets.keys()) {
      if (!next.has(id)) {
        changed = true;
        this.attempted.delete(id);
        this.offers.delete(id);
      }
    }
    this.targets = next;
    if (changed) this.revision++;
    if (changed && this.started) this.loop.reschedule(0);
  }

  setActive(active: boolean) {
    this.loop.setActive(active);
  }

  refreshNotices() {
    if (this.started) this.loop.reschedule(0);
  }

  private async check(target: ReleaseCheckTarget, signal: AbortSignal) {
    try {
      const version = await Effect.runPromise(
        Effect.tryPromise({
          try: (signal) => target.check(signal),
          catch: (cause) => new ReleaseCheckError({ id: target.id, cause }),
        }).pipe(Effect.timeout("20 seconds")),
        { signal },
      );
      const current = this.targets.get(target.id);
      if (
        !signal.aborted &&
        version !== undefined &&
        current?.source === target.source &&
        current.currentVersion === target.currentVersion &&
        (target.group === "server" || current.latestVersion === target.latestVersion)
      )
        this.offers.set(target.id, version);
    } catch (error) {
      if (!signal.aborted)
        Effect.runFork(Effect.logDebug("Automatic release check failed", { id: target.id, error }));
    }
  }

  private candidates() {
    return [...this.targets.values()].flatMap((target) => {
      const latestVersion = this.offers.get(target.id);
      return latestVersion && isNewerStableVersion(latestVersion, target.currentVersion)
        ? [{ ...target, latestVersion }]
        : [];
    });
  }

  private async run(signal: AbortSignal) {
    this.started = true;
    const revision = this.revision;
    const now = this.now();
    const due = [...this.targets.values()].filter((target) => {
      const last = this.attempted.get(target.id);
      return last === undefined || now < last || now - last >= UPDATE_CHECK_INTERVAL_MS;
    });
    for (const target of due) this.attempted.set(target.id, now);
    await Promise.all(due.map((target) => this.check(target, signal)));
    if (signal.aborted) {
      for (const target of due) this.attempted.delete(target.id);
      return;
    }
    for (const group of ["client", "server"] as const) {
      const candidates = this.candidates().filter((target) => target.group === group);
      await this.ledger.notify(
        candidates.map((target) => target.id),
        signal,
        (ids) => this.presentCurrent(group, candidates, ids),
      );
    }
    const remaining = [...this.targets.keys()].map(
      (id) =>
        (this.attempted.get(id) ?? this.now() - UPDATE_CHECK_INTERVAL_MS) +
        UPDATE_CHECK_INTERVAL_MS -
        this.now(),
    );
    this.loop.reschedule(
      revision !== this.revision
        ? 0
        : Math.min(
            UPDATE_CHECK_INTERVAL_MS,
            ...remaining,
            this.ledger.nextDelay(this.candidates().map((target) => target.id)),
          ),
    );
  }

  private presentCurrent(
    group: "client" | "server",
    snapshot: readonly ReleaseCheckTarget[],
    ids: readonly string[],
  ) {
    const current = this.candidates().filter(
      (target) =>
        ids.includes(target.id) &&
        snapshot.some(
          (previous) =>
            previous.id === target.id &&
            previous.source === target.source &&
            previous.currentVersion === target.currentVersion &&
            previous.latestVersion === target.latestVersion,
        ),
    );
    return current.length > 0 && this.present(group, current)
      ? current.map((target) => target.id)
      : [];
  }
}
