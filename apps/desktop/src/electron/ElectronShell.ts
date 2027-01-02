import { MAC_PERMISSION_SETTINGS_URLS } from "../permissions/MacPermission.ts";
import {
  isIpv6Literal,
  isLocalEditorFileUrl,
  isSafeRemoteSshAuthority,
  REMOTE_CAPABLE_EDITOR_IDS,
  remoteSchemeForEditor,
  ZED_REMOTE_SCHEMES,
  type SystemSettingsPane,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import * as Electron from "electron";

// Remote editor deep links and local editor file links must reach the OS handler.
const SAFE_WEB_PROTOCOLS = new Set(["http:", "https:"]);
const ZED_PROTOCOLS = new Set(ZED_REMOTE_SCHEMES.map((scheme) => `${scheme}:`));
const REMOTE_EDITOR_PROTOCOLS = new Set([
  ...REMOTE_CAPABLE_EDITOR_IDS.flatMap((id) => {
    const scheme = remoteSchemeForEditor(id);
    return scheme === undefined ? [] : [`${scheme}:`];
  }),
  ...ZED_PROTOCOLS,
]);

// "Use T3 Code in another app" opens these apps (apps/web/src/components/mcp/mcpApps.ts). Match
// each exact link shape the wizard sends, never a whole scheme.
const isAppLaunchUrl = (url: URL) =>
  url.protocol === "grokbot:" &&
  url.host === "app" &&
  url.pathname === "/v1/prompt" &&
  url.username.length === 0 &&
  url.password.length === 0 &&
  url.hash.length === 0 &&
  [...url.searchParams.keys()].join() === "text";

// Zed embeds [user@]host[:port] in the path; allow bracketed IPv6 and numeric ports, reject passwords.
const ZED_SSH_AUTHORITY_HOST =
  /^(?:(?<user>[^/@:]+)@)?(?<host>\[[^/@[\]]+\]|[^/@:[\]]+)(?::(?<port>\d{1,5}))?$/;

function decodeComponent(value: string): string | null {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

function isSafeZedSshPathname(pathname: string): boolean {
  if (!pathname.startsWith("/")) return false;
  const slashAfterHost = pathname.indexOf("/", 1);
  if (slashAfterHost === -1) return false;
  const match = ZED_SSH_AUTHORITY_HOST.exec(pathname.slice(1, slashAfterHost));
  if (match === null) return false;
  const rawUser = match.groups?.user;
  const decodedUser = rawUser === undefined ? undefined : decodeComponent(rawUser);
  if (decodedUser === null) return false;
  const rawHost = match.groups?.host ?? "";
  const decodedHost = rawHost.startsWith("[")
    ? isIpv6Literal(rawHost)
      ? rawHost
      : null
    : decodeComponent(rawHost);
  if (decodedHost === null || !isSafeRemoteSshAuthority(decodedHost, decodedUser)) return false;
  const rawPort = match.groups?.port;
  if (rawPort !== undefined) {
    const port = Number(rawPort);
    if (!Number.isInteger(port) || port < 1 || port > 65535) return false;
  }
  return true;
}

function isSafeJetBrainsRemoteUrl(url: URL): boolean {
  if (url.host !== "gateway" || url.pathname !== "/ssh/environment") return false;
  const host = url.searchParams.get("h") ?? "";
  const username = url.searchParams.get("u") ?? undefined;
  return isSafeRemoteSshAuthority(host, username);
}

const isRemoteEditorUrl = (url: URL) =>
  REMOTE_EDITOR_PROTOCOLS.has(url.protocol) &&
  url.username.length === 0 &&
  url.password.length === 0 &&
  (ZED_PROTOCOLS.has(url.protocol)
    ? url.host === "ssh" &&
      url.search.length === 0 &&
      url.hash.length === 0 &&
      isSafeZedSshPathname(url.pathname)
    : url.protocol === "jetbrains:"
      ? isSafeJetBrainsRemoteUrl(url)
      : url.host === "vscode-remote" &&
        url.pathname.startsWith("/ssh-remote+") &&
        url.pathname.length > "/ssh-remote+".length);

export function parseSafeExternalUrl(rawUrl: unknown): Option.Option<string> {
  if (typeof rawUrl !== "string") {
    return Option.none();
  }

  try {
    const url = new URL(rawUrl);
    return SAFE_WEB_PROTOCOLS.has(url.protocol) ||
      isAppLaunchUrl(url) ||
      isRemoteEditorUrl(url) ||
      isLocalEditorFileUrl(url)
      ? Option.some(url.href)
      : Option.none();
  } catch {
    return Option.none();
  }
}

/** Links that open in the browser, for callers such as popups that carry no identity. */
export const parseWebExternalUrl = (rawUrl: unknown): Option.Option<string> =>
  Option.filter(parseSafeExternalUrl(rawUrl), (url) =>
    SAFE_WEB_PROTOCOLS.has(new URL(url).protocol),
  );

export class ElectronShell extends Context.Service<
  ElectronShell,
  {
    readonly openExternal: (rawUrl: unknown) => Effect.Effect<boolean>;
    readonly openPath: (targetPath: string) => Effect.Effect<string>;
    readonly openSystemSettings: (pane: SystemSettingsPane) => Effect.Effect<boolean>;
    readonly copyText: (text: string) => Effect.Effect<void>;
    readonly showItemInFolder: (path: string) => Effect.Effect<void>;
  }
>()("@t3tools/desktop/electron/ElectronShell") {}

/** @public */
export const make = ElectronShell.of({
  openExternal: Effect.fn("ElectronShell.openExternal")(function (rawUrl) {
    return Option.match(parseSafeExternalUrl(rawUrl), {
      onNone: () => Effect.succeed(false),
      onSome: (externalUrl) =>
        Effect.promise(() =>
          Electron.shell.openExternal(externalUrl).then(
            () => true,
            () => false,
          ),
        ),
    });
  }),
  openPath: Effect.fn("ElectronShell.openPath")(function (targetPath) {
    return Effect.promise(() => Electron.shell.openPath(targetPath));
  }),
  openSystemSettings: Effect.fn("ElectronShell.openSystemSettings")(function (pane) {
    return Effect.promise(() =>
      Electron.shell.openExternal(MAC_PERMISSION_SETTINGS_URLS[pane]).then(
        () => true,
        () => false,
      ),
    );
  }),
  copyText: Effect.fn("ElectronShell.copyText")(function (text) {
    return Effect.promise(() => Electron.clipboard.writeText(text).catch(() => undefined));
  }),
  showItemInFolder: Effect.fn("ElectronShell.showItemInFolder")(function (path) {
    return Effect.sync(() => Electron.shell.showItemInFolder(path));
  }),
});

export const layer = Layer.succeed(ElectronShell, make);
