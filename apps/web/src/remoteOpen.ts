import {
  connectionRoutes,
  type ConnectionRoute,
  type ConnectionTarget,
} from "@t3tools/client-runtime/connection";
import {
  buildRemoteOpenUrl,
  EDITORS,
  isIpv6Literal,
  isSafeRemoteSshAuthority,
  normalizePositiveInt,
  normalizeRemotePort,
  REMOTE_CAPABLE_EDITOR_IDS,
  type DesktopOpenRemoteEditorInput,
  type EditorId,
  type EnvironmentId,
  type RemoteOpenTarget,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Atom } from "effect/reactivity";
import { useAtomValue } from "@effect/atom-react";
import { msg } from "gt-react";

import { browserClientOs, type BrowserIdentity } from "~/connection/clientMetadata";
import { isDesktopLocalConnectionTarget } from "~/connection/desktopLocal";
import { isLoopbackHostname } from "~/environments/primary/target";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import type { MessageResolver } from "~/i18n/messages";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { environmentPresentations } from "~/state/presentation";
import { hostEnvironmentIdAtom } from "~/state/primaryEnvironment";

export interface RemoteOpenHost {
  readonly kind: "ssh-alias" | RemoteOpenTarget["kind"];
  readonly host: string;
  readonly username?: string;
  readonly port?: number;
}

export type RemoteOpenState =
  | { readonly mode: "local-exec" }
  | { readonly mode: "remote-links"; readonly host: RemoteOpenHost }
  | { readonly mode: "remote-unavailable" };

export type RemoteOpenMode = RemoteOpenState["mode"];

export interface RemoteOpenResolution {
  readonly state: RemoteOpenState;
  readonly isResolved: boolean;
}

const LOCAL_EXEC: RemoteOpenState = { mode: "local-exec" };
const REMOTE_UNAVAILABLE: RemoteOpenState = { mode: "remote-unavailable" };
const UNRESOLVED_REMOTE_OPEN: RemoteOpenResolution = {
  state: LOCAL_EXEC,
  isResolved: false,
};

function parseHostname(url: string): string | null {
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
}

function firstSshTarget(routes: ReadonlyArray<ConnectionRoute>) {
  for (const route of routes) {
    const profile = Option.getOrNull(route.profile);
    if (
      profile?._tag === "SshConnectionProfile" &&
      (profile.target.alias.trim().length > 0 || profile.target.hostname.trim().length > 0)
    ) {
      return profile.target;
    }
  }
  return null;
}

function parseSshRouteHost(sshTarget: {
  readonly alias: string;
  readonly hostname: string;
  readonly username: string | null;
  readonly port: number | null;
}): RemoteOpenHost | null {
  const destination = sshTarget.alias.trim() || sshTarget.hostname.trim();
  const userSeparator = destination.lastIndexOf("@");
  const parsedHost = (
    userSeparator === -1 ? destination : destination.slice(userSeparator + 1)
  ).trim();
  const host = parsedHost.length > 0 ? parsedHost : sshTarget.hostname.trim();
  if (host.length === 0) return null;
  const aliasUser = userSeparator === -1 ? "" : destination.slice(0, userSeparator).trim();
  const explicitUser = sshTarget.username?.trim() ?? "";
  const username = explicitUser.length > 0 ? explicitUser : aliasUser.length > 0 ? aliasUser : null;
  const port = normalizeRemotePort(sshTarget.port);
  return {
    kind: "ssh-alias",
    host,
    ...(username === null ? {} : { username }),
    ...(port === undefined ? {} : { port }),
  };
}

export function resolveRemoteOpenState(input: {
  readonly target: ConnectionTarget | null;
  /** The environment's saved routes, preferred route first. */
  readonly routes: ReadonlyArray<ConnectionRoute>;
  readonly remoteOpenTargets: ReadonlyArray<RemoteOpenTarget> | undefined;
  readonly isDesktopRenderer: boolean;
  readonly hostEnvironmentId: string | null;
}): RemoteOpenState {
  const { target } = input;
  if (target === null || target.environmentId === input.hostEnvironmentId) {
    return LOCAL_EXEC;
  }
  if (target._tag === "PrimaryConnectionTarget") {
    // Desktop owns its primary even at a non-loopback WSL2 NAT address.
    if (input.isDesktopRenderer) return LOCAL_EXEC;
    const hostname = parseHostname(target.httpBaseUrl);
    if (hostname !== null && isLoopbackHostname(hostname)) return LOCAL_EXEC;
  } else if (isDesktopLocalConnectionTarget(target)) {
    return LOCAL_EXEC;
  }

  const sshTarget = firstSshTarget(input.routes);
  const sshHost = sshTarget === null ? null : parseSshRouteHost(sshTarget);
  if (sshHost !== null) {
    return { mode: "remote-links", host: sshHost };
  }
  const advertised = input.remoteOpenTargets?.[0];
  if (advertised !== undefined) {
    const port = normalizeRemotePort(advertised.port);
    return {
      mode: "remote-links",
      host: {
        kind: advertised.kind,
        host: advertised.host,
        ...(advertised.username === undefined ? {} : { username: advertised.username }),
        ...(port === undefined ? {} : { port }),
      },
    };
  }
  return REMOTE_UNAVAILABLE;
}

export function canOpenEditorInRemoteMode(input: {
  readonly remoteOpenMode: RemoteOpenMode;
  readonly canOperateHost: boolean;
  readonly remoteCapableEditors: ReadonlyArray<EditorId>;
}): boolean {
  if (input.remoteOpenMode === "local-exec") return input.canOperateHost;
  return input.remoteOpenMode === "remote-links" && input.remoteCapableEditors.length > 0;
}

function remoteOpenStatesEqual(previous: RemoteOpenState, next: RemoteOpenState): boolean {
  if (previous.mode !== next.mode) return false;
  if (previous.mode !== "remote-links" || next.mode !== "remote-links") return true;
  return (
    previous.host.kind === next.host.kind &&
    previous.host.host === next.host.host &&
    previous.host.username === next.host.username &&
    previous.host.port === next.host.port
  );
}

// Config pushes recreate presentations; preserve equal resolutions to avoid re-rendering file links.
const remoteOpenResolutionAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get): RemoteOpenResolution => {
    const presentation = get(environmentPresentations.presentationAtom(environmentId));
    const entry = presentation?.entry ?? null;
    if (entry === null) {
      return UNRESOLVED_REMOTE_OPEN;
    }
    const next: RemoteOpenResolution = {
      state: resolveRemoteOpenState({
        target: entry.target,
        routes: connectionRoutes(entry),
        remoteOpenTargets: presentation?.serverConfig?.remoteOpenTargets,
        isDesktopRenderer: typeof window !== "undefined" && window.desktopBridge !== undefined,
        hostEnvironmentId: get(hostEnvironmentIdAtom),
      }),
      isResolved: true,
    };
    const previous = Option.getOrNull(get.self<RemoteOpenResolution>());
    return previous !== null &&
      previous.isResolved &&
      remoteOpenStatesEqual(previous.state, next.state)
      ? previous
      : next;
  }).pipe(Atom.withLabel(`remote-open-resolution:${environmentId}`)),
);

const UNRESOLVED_REMOTE_OPEN_ATOM = Atom.make(UNRESOLVED_REMOTE_OPEN);

export function readRemoteOpenResolution(
  environmentId: EnvironmentId | null,
): RemoteOpenResolution {
  return environmentId === null
    ? UNRESOLVED_REMOTE_OPEN
    : appAtomRegistry.get(remoteOpenResolutionAtom(environmentId));
}

export function useRemoteOpenResolution(environmentId: EnvironmentId | null): RemoteOpenResolution {
  return useAtomValue(
    environmentId === null ? UNRESOLVED_REMOTE_OPEN_ATOM : remoteOpenResolutionAtom(environmentId),
  );
}

export function useRemoteOpenState(environmentId: EnvironmentId | null): RemoteOpenState {
  return useRemoteOpenResolution(environmentId).state;
}

const REMOTE_FALLBACK_EDITORS: ReadonlyArray<EditorId> = ["vscode"];

// Phone and tablet browsers have no desktop editor to receive a vscode:// remote link.
export function remoteFallbackEditors(identity: BrowserIdentity): ReadonlyArray<EditorId> {
  const os = browserClientOs(identity);
  return os === "iOS" || os === "Android" ? [] : REMOTE_FALLBACK_EDITORS;
}

// Probed once per page: installed editors rarely change, and the probe spawns processes.
const remoteCapableEditorsAtom = Atom.make((get): ReadonlyArray<EditorId> => {
  const probe =
    typeof window !== "undefined" ? window.desktopBridge?.probeRemoteEditors : undefined;
  probe?.().then(
    (ids) => {
      const remoteCapable = ids.filter((id) => REMOTE_CAPABLE_EDITOR_IDS.includes(id));
      if (remoteCapable.length > 0) get.setSelf(remoteCapable);
    },
    () => undefined,
  );
  return remoteFallbackEditors(
    typeof navigator !== "undefined"
      ? navigator
      : { userAgent: "", platform: "", maxTouchPoints: 0 },
  );
}).pipe(Atom.keepAlive, Atom.withLabel("remote-capable-editors"));

export function readRemoteCapableEditors(): ReadonlyArray<EditorId> {
  return appAtomRegistry.get(remoteCapableEditorsAtom);
}

export function useRemoteCapableEditors(): ReadonlyArray<EditorId> {
  return useAtomValue(remoteCapableEditorsAtom);
}

/** Resolves false when the desktop refuses the URL, including unsupported editor schemes. */
export async function openRemoteEditorUrl(url: string): Promise<boolean> {
  const bridge = typeof window !== "undefined" ? window.desktopBridge : undefined;
  if (bridge !== undefined) {
    try {
      return await bridge.openExternal(url);
    } catch {
      return false;
    }
  }
  window.location.assign(url);
  return true;
}

export async function openRemoteEditor(input: DesktopOpenRemoteEditorInput): Promise<boolean> {
  const host = input.host.trim();
  const username = input.username?.trim() || undefined;
  const projectRoot = input.projectRoot?.trim() ? input.projectRoot : undefined;
  if (
    host.length === 0 ||
    input.absolutePath.trim().length === 0 ||
    !isSafeRemoteSshAuthority(host, username)
  ) {
    return false;
  }
  const port = normalizeRemotePort(input.port);
  const line = normalizePositiveInt(input.line);
  const column = line === undefined ? undefined : normalizePositiveInt(input.column);
  const payload: DesktopOpenRemoteEditorInput = {
    editor: input.editor,
    host,
    ...(username === undefined ? {} : { username }),
    ...(port === undefined ? {} : { port }),
    absolutePath: input.absolutePath,
    ...(input.isFile === undefined ? {} : { isFile: input.isFile }),
    ...(line === undefined ? {} : { line }),
    ...(column === undefined ? {} : { column }),
    ...(projectRoot === undefined ? {} : { projectRoot }),
  };
  const bridge = typeof window !== "undefined" ? window.desktopBridge : undefined;
  if (bridge?.openRemoteEditor !== undefined) {
    try {
      return await bridge.openRemoteEditor(payload);
    } catch {
      return false;
    }
  }
  const url = buildRemoteOpenUrl(payload);
  return url === undefined ? false : openRemoteEditorUrl(url);
}

export function formatRemoteOpenHostLabel(
  host: Pick<RemoteOpenHost, "host" | "username" | "port">,
): string {
  const formattedHost =
    isIpv6Literal(host.host) && !host.host.startsWith("[") ? `[${host.host}]` : host.host;
  const port = normalizeRemotePort(host.port);
  const hostWithPort = port === undefined ? formattedHost : `${formattedHost}:${port}`;
  return host.username ? `${host.username}@${hostWithPort}` : hostWithPort;
}

const REMOTE_EDITOR_LABEL_BY_ID = new Map(EDITORS.map((editor) => [editor.id, editor.label]));

export function remoteEditorOpenFailureToast(input: {
  readonly editor: EditorId;
  readonly host: Pick<RemoteOpenHost, "host" | "username" | "port"> | string;
  readonly resolve: MessageResolver;
}): { readonly title: string; readonly description: string } {
  const editorLabel = REMOTE_EDITOR_LABEL_BY_ID.get(input.editor) ?? input.editor;
  const hostLabel =
    typeof input.host === "string" ? input.host : formatRemoteOpenHostLabel(input.host);
  return {
    title: input.resolve(msg("Could not open in {editor}", { editor: editorLabel })),
    description: input.resolve(
      msg(
        "Check that {editor} is installed locally and SSH access to {host} works with your SSH key.",
        { editor: editorLabel, host: hostLabel },
      ),
    ),
  };
}

const REMOTE_OPEN_HINT_KEY = "t3code:remote-open-hint-seen";

export function useRemoteOpenHint(): readonly [seen: boolean, markSeen: () => void] {
  const [seen, setSeen] = useLocalStorage(REMOTE_OPEN_HINT_KEY, false, Schema.Boolean);
  return [seen, () => setSeen(true)] as const;
}
