import { type RemoteOpenTarget } from "@t3tools/contracts";
import { isLocalLoopbackHost, isTailnetHost } from "@t3tools/shared/hostClassification";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as NetService from "@t3tools/shared/Net";
import { readTailscaleSshEnabled, readTailscaleStatus } from "@t3tools/tailscale";
import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as ProcessRunner from "../processRunner.ts";
import { makeStaleWhileRevalidate } from "./staleWhileRevalidate.ts";

const DEFAULT_SSH_PORT = 22;
const MAX_SSH_PROBE_PORTS = 4;
const SSHD_CONFIG_PATH = "/etc/ssh/sshd_config";
const SSHD_CONFIG_DROPIN_DIR = "/etc/ssh/sshd_config.d";
// Host addresses carry no zone, so dialing one leaves through an arbitrary interface.
const IPV6_LINK_LOCAL = /^fe[89ab][0-9a-f]:/i;
const TARGETS_CACHE_TTL = "60 seconds";
// sshd's default MaxStartups 10:30:100 drops connections past 10 unauthenticated
// ones; Docker hosts list a gateway address per running bridge network.
const SSH_PROBE_BATCH = 4;

export function parseSshdConfigPorts(contents: string): ReadonlyArray<number> {
  const ports: Array<number> = [];
  for (const rawLine of contents.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, "").trim();
    if (line.length === 0) continue;
    // Directives inside Match blocks apply conditionally; stop at the first Match block.
    if (/^match\b/i.test(line)) break;
    const match = /^port(?:\s*=\s*|\s+)"?(\d+)"?$/i.exec(line);
    if (match === null) continue;
    const port = Number(match[1]);
    if (Number.isInteger(port) && port >= 1 && port <= 65535 && !ports.includes(port)) {
      ports.push(port);
    }
  }
  return ports;
}

export class RemoteOpenTargets extends Context.Service<
  RemoteOpenTargets,
  {
    readonly resolveTargets: () => Effect.Effect<ReadonlyArray<RemoteOpenTarget>>;
  }
>()("t3/environment/RemoteOpenTargets") {}

/** @public */
export const make = Effect.gen(function* () {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const net = yield* NetService.NetService;
  const processRunner = yield* ProcessRunner.ProcessRunner;
  const layerFsOption = yield* Effect.serviceOption(FileSystem.FileSystem);

  // macOS publishes its Bonjour name (System Settings → Local Hostname), which can
  // differ from the Unix hostname; elsewhere mDNS uses the hostname's first label.
  const readMdnsHostLabel = Effect.gen(function* () {
    if ((yield* HostProcess.Platform) === "darwin") {
      const localHostName = yield* processRunner
        .run({
          command: "scutil",
          args: ["--get", "LocalHostName"],
          timeout: "5 seconds",
          timeoutBehavior: "timedOutResult",
        })
        .pipe(
          Effect.map((result) => (result.code === 0 ? result.stdout.trim() : "")),
          Effect.orElseSucceed(() => ""),
        );
      if (localHostName.length > 0) return localHostName;
    }
    const hostname = yield* HostProcess.Hostname;
    return hostname.split(".")[0]?.trim() ?? "";
  });

  const discoverCandidateSshPorts = Effect.gen(function* () {
    const ports: Array<number> = [];
    const pushPort = (port: number) => {
      if (
        Number.isInteger(port) &&
        port >= 1 &&
        port <= 65535 &&
        !ports.includes(port) &&
        ports.length < MAX_SSH_PROBE_PORTS
      ) {
        ports.push(port);
      }
    };

    const rawEnvPort = (yield* HostProcess.Environment).T3CODE_SSH_PORT?.trim();
    if (rawEnvPort && /^\d+$/.test(rawEnvPort)) {
      pushPort(Number(rawEnvPort));
    }

    const callFsOption = yield* Effect.serviceOption(FileSystem.FileSystem);
    const fsOption = Option.orElse(callFsOption, () => layerFsOption);
    if (Option.isSome(fsOption)) {
      const fs = fsOption.value;
      const dropInFiles = yield* fs
        .readDirectory(SSHD_CONFIG_DROPIN_DIR)
        .pipe(Effect.orElseSucceed(() => [] as Array<string>));
      const configFiles = [
        ...dropInFiles
          .filter((entry) => entry.endsWith(".conf"))
          .toSorted()
          .map((entry) => `${SSHD_CONFIG_DROPIN_DIR}/${entry}`),
        SSHD_CONFIG_PATH,
      ];
      for (const file of configFiles) {
        const contents = yield* fs.readFileString(file).pipe(Effect.orElseSucceed(() => null));
        if (contents === null) continue;
        for (const port of parseSshdConfigPorts(contents)) {
          pushPort(port);
        }
      }
    }

    if (ports.length === 0) {
      ports.push(DEFAULT_SSH_PORT);
    }
    return ports;
  });

  const sshdListensOnAnyPort = (addresses: Iterable<string>, port: number) =>
    Effect.findFirst(Arr.chunksOf(Arr.fromIterable(addresses), SSH_PROBE_BATCH), (batch) =>
      Effect.forEach(batch, (address) => net.hasListenerOnHost(port, address), {
        concurrency: "unbounded",
      }).pipe(Effect.map((listening) => listening.includes(true))),
    ).pipe(Effect.map(Option.isSome));

  const findListeningSshPort = Effect.fn("RemoteOpenTargets.findListeningSshPort")(function* (
    addresses: Iterable<string>,
    candidatePorts: ReadonlyArray<number>,
  ) {
    for (const port of candidatePorts) {
      if (yield* sshdListensOnAnyPort(addresses, port)) {
        return port;
      }
    }
    return null;
  });

  const discoverTailscaleTarget = Effect.fn("RemoteOpenTargets.discoverTailscaleTarget")(function* (
    magicDnsName: string,
    tailnetAddresses: ReadonlySet<string>,
    candidateSshPorts: ReadonlyArray<number>,
    username: string | null,
  ) {
    const tailnetPort = yield* findListeningSshPort(tailnetAddresses, candidateSshPorts);
    const tailscaleSsh =
      tailnetPort !== null
        ? false
        : yield* readTailscaleSshEnabled.pipe(
            Effect.orElseSucceed(() => false),
            Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
          );
    if (tailnetPort === null && !tailscaleSsh) return null;
    const effectivePort = tailnetPort ?? DEFAULT_SSH_PORT;
    return {
      kind: "tailscale" as const,
      host: magicDnsName,
      ...(username === null ? {} : { username }),
      ...(effectivePort !== DEFAULT_SSH_PORT ? { port: effectivePort } : {}),
    } satisfies RemoteOpenTarget;
  });

  const discoverMdnsTarget = Effect.fn("RemoteOpenTargets.discoverMdnsTarget")(function* (
    hostAddresses: ReadonlyArray<string>,
    tailnetAddresses: ReadonlySet<string>,
    candidateSshPorts: ReadonlyArray<number>,
    username: string | null,
  ) {
    // Dialing a VPN tunnel address can loop inside the VPN client (Zscaler on macOS).
    const tunnelAddresses = yield* yield* HostProcess.TunnelAddresses;
    const lanAddresses = hostAddresses.filter(
      (address) =>
        !isLocalLoopbackHost(address) &&
        !IPV6_LINK_LOCAL.test(address) &&
        !tailnetAddresses.has(address) &&
        !tunnelAddresses.has(address),
    );
    const lanPort = yield* findListeningSshPort(lanAddresses, candidateSshPorts);
    if (lanPort === null) return null;
    const mdnsHostLabel = yield* readMdnsHostLabel;
    if (mdnsHostLabel.length === 0) return null;
    return {
      kind: "mdns" as const,
      host: `${mdnsHostLabel}.local`,
      ...(username === null ? {} : { username }),
      ...(lanPort !== DEFAULT_SSH_PORT ? { port: lanPort } : {}),
    } satisfies RemoteOpenTarget;
  });

  const discoverTargets = Effect.gen(function* () {
    const username = yield* HostProcess.Username;
    const candidateSshPorts = yield* discoverCandidateSshPorts;
    const tailscaleStatus = yield* readTailscaleStatus.pipe(
      Effect.orElseSucceed(() => null),
      Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
    );
    const magicDnsName =
      tailscaleStatus?.running === false ? null : (tailscaleStatus?.magicDnsName ?? null);
    const hostAddresses = [...(yield* yield* HostProcess.Addresses)];
    // Status lists only IPv4; take the tailnet IPv6 address from the interfaces.
    const tailnetAddresses = new Set([
      ...(tailscaleStatus?.tailnetIpv4Addresses ?? []),
      ...hostAddresses.filter(isTailnetHost),
    ]);

    const targets: Array<RemoteOpenTarget> = [];
    // Probe the addresses each peer dials: sshd may be bound (ListenAddress) to
    // loopback, the LAN or the tailnet alone, and Tailscale SSH needs no sshd.
    if (magicDnsName !== null) {
      const tailnet = yield* discoverTailscaleTarget(
        magicDnsName,
        tailnetAddresses,
        candidateSshPorts,
        username,
      );
      if (tailnet !== null) targets.push(tailnet);
    }

    const mdns = yield* discoverMdnsTarget(
      hostAddresses,
      tailnetAddresses,
      candidateSshPorts,
      username,
    );
    if (mdns !== null) targets.push(mdns);

    return targets;
  });

  // Advertised on every client connect; probing sshd and tailscaled is slow
  // on a loaded host, so serve the last result while it refreshes.
  const resolveTargets = yield* makeStaleWhileRevalidate(discoverTargets, TARGETS_CACHE_TTL);

  return RemoteOpenTargets.of({
    resolveTargets: Effect.fn("RemoteOpenTargets.resolveTargets")(function () {
      return resolveTargets;
    }),
  });
});

export const layer = Layer.effect(RemoteOpenTargets, make);
