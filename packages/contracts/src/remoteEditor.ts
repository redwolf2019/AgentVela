import { EDITORS, remoteSchemeForEditor, type EditorId } from "./editor.ts";

export const ZED_REMOTE_SCHEMES = ["zed", "zed-preview", "zed-nightly"] as const;
export type ZedRemoteScheme = (typeof ZED_REMOTE_SCHEMES)[number];

const UNSAFE_REMOTE_HOST_CHARS = /[\s\u0000-\u001f\u007f:/\\@[\]?#]/;
const UNSAFE_REMOTE_USER_CHARS = /[\s\u0000-\u001f\u007f:/\\@?#]/;

function stripIpv6Brackets(host: string): string {
  return host.startsWith("[") && host.endsWith("]") ? host.slice(1, -1) : host;
}

export function isIpv6Literal(host: string): boolean {
  const bare = stripIpv6Brackets(host);
  if (!bare.includes(":") || /[\s[\]\u0000-\u001f\u007f]/.test(bare)) return false;
  try {
    const parsed = new URL(`http://[${bare}]/`);
    return parsed.hostname.startsWith("[") && parsed.hostname.endsWith("]");
  } catch {
    return false;
  }
}

export function normalizeRemotePort(port: number | null | undefined): number | undefined {
  return typeof port === "number" &&
    Number.isInteger(port) &&
    port >= 1 &&
    port <= 65535 &&
    port !== 22
    ? port
    : undefined;
}

export function normalizePositiveInt(value: number | undefined): number | undefined {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 ? value : undefined;
}

export function isSafeRemoteSshAuthority(host: string, username?: string): boolean {
  if (host.length === 0) return false;
  const hostSafe = isIpv6Literal(host)
    ? true
    : !host.startsWith("-") && !UNSAFE_REMOTE_HOST_CHARS.test(host);
  if (!hostSafe) return false;
  if (username === undefined) return true;
  return (
    username.length > 0 && !username.startsWith("-") && !UNSAFE_REMOTE_USER_CHARS.test(username)
  );
}

function normalizeZedRemotePath(absolutePath: string): string {
  const posixPath = absolutePath.replaceAll("\\", "/");
  const windowsDrive = /^\/?([A-Za-z]):(?:\/(.*))?$/.exec(posixPath);
  if (windowsDrive !== null) {
    const drive = windowsDrive[1]!;
    const rest = windowsDrive[2] ?? "";
    const encodedRest = rest
      .split("/")
      .filter((segment) => segment.length > 0)
      .map(encodeURIComponent)
      .join("/");
    if (drive.toLowerCase() === "c") {
      return encodedRest.length > 0 ? `/${encodedRest}` : "/";
    }
    return encodedRest.length > 0
      ? `/${drive.toUpperCase()}:/${encodedRest}`
      : `/${drive.toUpperCase()}:/`;
  }
  const rootedPath = posixPath.startsWith("/") ? posixPath : `/${posixPath}`;
  return rootedPath.split("/").map(encodeURIComponent).join("/");
}

function formatLineColumnSuffix(line?: number, column?: number): string {
  const validLine = normalizePositiveInt(line);
  if (validLine === undefined) return "";
  const validColumn = normalizePositiveInt(column);
  return validColumn === undefined ? `:${validLine}` : `:${validLine}:${validColumn}`;
}

function formatZedSshSuffix(input: {
  readonly host: string;
  readonly username?: string;
  readonly port?: number;
  readonly absolutePath: string;
  readonly line?: number;
  readonly column?: number;
}): string {
  const encodedHost = isIpv6Literal(input.host)
    ? `[${stripIpv6Brackets(input.host)}]`
    : encodeURIComponent(input.host);
  const port = normalizeRemotePort(input.port);
  const hostWithPort = port === undefined ? encodedHost : `${encodedHost}:${port}`;
  // Zed reads this segment as ssh URL userinfo, so `@` and `:port` stay literal.
  const zedDestination =
    input.username === undefined
      ? hostWithPort
      : `${encodeURIComponent(input.username)}@${hostWithPort}`;
  return `${zedDestination}${normalizeZedRemotePath(input.absolutePath)}${formatLineColumnSuffix(input.line, input.column)}`;
}

function normalizeComparisonPath(rawPath: string): string {
  const posix = rawPath.replaceAll("\\", "/").replace(/\/+$/, "");
  const windowsDrive = /^\/?([A-Za-z]):(.*)$/.exec(posix);
  if (windowsDrive !== null) {
    return `/${windowsDrive[1]!.toLowerCase()}:${windowsDrive[2] ?? ""}`;
  }
  return posix.length === 0 ? "/" : posix;
}

function isDistinctAncestorPath(projectRoot: string, targetPath: string): boolean {
  const root = normalizeComparisonPath(projectRoot);
  const target = normalizeComparisonPath(targetPath);
  if (root === target) return false;
  return target.startsWith(root === "/" ? "/" : `${root}/`);
}

export const buildZedSshCliTargets = (input: {
  readonly host: string;
  readonly username?: string;
  readonly port?: number;
  readonly absolutePath: string;
  readonly isFile?: boolean;
  readonly line?: number;
  readonly column?: number;
  readonly projectRoot?: string;
}): readonly [string] | readonly [string, string] | undefined => {
  if (!isSafeRemoteSshAuthority(input.host, input.username)) {
    return undefined;
  }
  const fileTarget = `ssh://${formatZedSshSuffix(input)}`;
  if (
    input.isFile === true &&
    input.projectRoot !== undefined &&
    isDistinctAncestorPath(input.projectRoot, input.absolutePath)
  ) {
    const rootTarget = `ssh://${formatZedSshSuffix({
      host: input.host,
      ...(input.username === undefined ? {} : { username: input.username }),
      ...(input.port === undefined ? {} : { port: input.port }),
      absolutePath: input.projectRoot,
    })}`;
    return [rootTarget, fileTarget];
  }
  return [fileTarget];
};

function buildJetBrainsRemoteUrl(input: {
  readonly scheme: string;
  readonly productCode: string;
  readonly host: string;
  readonly username?: string;
  readonly port?: number;
  readonly absolutePath: string;
}): string {
  const params = new URLSearchParams({
    h: stripIpv6Brackets(input.host),
    launchIde: "true",
    ideHint: input.productCode,
    projectHint: input.absolutePath.replaceAll("\\", "/"),
  });
  if (input.username !== undefined) {
    params.set("u", input.username);
  }
  const port = normalizeRemotePort(input.port);
  if (port !== undefined) {
    params.set("p", String(port));
  }
  return `${input.scheme}://gateway/ssh/environment?${params.toString()}`;
}

function buildVsCodeRemoteUrl(input: {
  readonly scheme: string;
  readonly host: string;
  readonly username?: string;
  readonly port?: number;
  readonly absolutePath: string;
  readonly isFile?: boolean;
  readonly line?: number;
  readonly column?: number;
}): string {
  const port = normalizeRemotePort(input.port);
  const bareHost = stripIpv6Brackets(input.host);
  const hostLiteral = isIpv6Literal(input.host) ? `[${bareHost}]` : input.host;
  // Windows server paths (`C:\...`) appear as `/C:/...` in vscode-remote URIs.
  const posixPath = input.absolutePath.replaceAll("\\", "/");
  const rootedPath = posixPath.startsWith("/") ? posixPath : `/${posixPath}`;
  const encodedPath = rootedPath.split("/").map(encodeURIComponent).join("/");
  const plainDestination =
    input.username === undefined ? hostLiteral : `${input.username}@${hostLiteral}`;
  // Remote-SSH splits the decoded authority on "+" and reads custom ports from its hex JSON form.
  const destination =
    plainDestination.includes("+") || port !== undefined
      ? Array.from(
          new TextEncoder().encode(
            JSON.stringify({
              hostName: bareHost,
              ...(input.username === undefined ? {} : { user: input.username }),
              ...(port === undefined ? {} : { port }),
            }),
          ),
          (byte) => byte.toString(16).padStart(2, "0"),
        ).join("")
      : plainDestination;
  const validLine = normalizePositiveInt(input.line);
  const line = validLine ?? 1;
  const column = validLine === undefined ? 1 : (normalizePositiveInt(input.column) ?? 1);
  // VS Code opens a bare vscode-remote path as a folder; a trailing position makes it open the file.
  // Without windowId=_blank, a folder link replaces the user's last active window.
  return `${input.scheme}://vscode-remote/ssh-remote+${encodeURIComponent(destination)}${encodedPath}${
    input.isFile ? `:${line}:${column}` : "?windowId=_blank"
  }`;
}

export const buildRemoteOpenUrl = (input: {
  readonly editor: EditorId;
  readonly host: string;
  readonly username?: string;
  readonly port?: number;
  readonly absolutePath: string;
  readonly isFile?: boolean;
  readonly line?: number;
  readonly column?: number;
  readonly zedScheme?: ZedRemoteScheme;
}): string | undefined => {
  const scheme = remoteSchemeForEditor(input.editor);
  if (scheme === undefined || !isSafeRemoteSshAuthority(input.host, input.username)) {
    return undefined;
  }
  const editor = EDITORS.find((candidate) => candidate.id === input.editor);
  if (editor !== undefined && "jetbrainsProductCode" in editor) {
    return buildJetBrainsRemoteUrl({
      scheme,
      productCode: editor.jetbrainsProductCode,
      host: input.host,
      ...(input.username === undefined ? {} : { username: input.username }),
      ...(input.port === undefined ? {} : { port: input.port }),
      absolutePath: input.absolutePath,
    });
  }
  if (input.editor === "zed") {
    const zedScheme = input.zedScheme ?? "zed";
    return `${zedScheme}://ssh/${formatZedSshSuffix(input)}`;
  }
  return buildVsCodeRemoteUrl({
    scheme,
    host: input.host,
    ...(input.username === undefined ? {} : { username: input.username }),
    ...(input.port === undefined ? {} : { port: input.port }),
    absolutePath: input.absolutePath,
    ...(input.isFile === undefined ? {} : { isFile: input.isFile }),
    ...(input.line === undefined ? {} : { line: input.line }),
    ...(input.column === undefined ? {} : { column: input.column }),
  });
};
