import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { RemoteOpenTarget } from "./editor.ts";
import {
  buildRemoteOpenUrl,
  buildZedSshCliTargets,
  isIpv6Literal,
  isSafeRemoteSshAuthority,
} from "./remoteEditor.ts";

describe("isIpv6Literal & isSafeRemoteSshAuthority", () => {
  it("validates IPv6 literals including IPv4-mapped addresses and rejects malformed colons", () => {
    expect(isIpv6Literal("2001:db8::1")).toBe(true);
    expect(isIpv6Literal("[2001:db8::1]")).toBe(true);
    expect(isIpv6Literal("::1")).toBe(true);
    expect(isIpv6Literal("::ffff:192.0.2.1")).toBe(true);
    expect(isIpv6Literal(":::")).toBe(false);
    expect(isIpv6Literal("not-ipv6")).toBe(false);
    expect(isIpv6Literal("sol:2222")).toBe(false);
  });

  it("rejects SSH option injection, embedded credentials, and whitespace in host or username", () => {
    expect(isSafeRemoteSshAuthority("sol", "vm+demo")).toBe(true);
    expect(isSafeRemoteSshAuthority("2001:db8::1", "me")).toBe(true);
    expect(isSafeRemoteSshAuthority("-oProxyCommand=id")).toBe(false);
    expect(isSafeRemoteSshAuthority("sol", "-oProxyCommand=id")).toBe(false);
    expect(isSafeRemoteSshAuthority("sol", "user:secret")).toBe(false);
    expect(isSafeRemoteSshAuthority("user@evil")).toBe(false);
    expect(isSafeRemoteSshAuthority("sol\nid")).toBe(false);
    expect(isSafeRemoteSshAuthority("sol", "user -oProxyCommand=id")).toBe(false);
  });
});

describe("buildRemoteOpenUrl", () => {
  it("formats custom SSH ports, IPv6 hosts, line/column, and Zed channels", () => {
    expect(
      buildRemoteOpenUrl({
        editor: "zed",
        host: "sol",
        username: "me",
        port: 2222,
        absolutePath: "/work/my file.ts",
        isFile: true,
        line: 42,
        column: 7,
      }),
    ).toBe("zed://ssh/me@sol:2222/work/my%20file.ts:42:7");

    expect(
      buildRemoteOpenUrl({
        editor: "zed",
        host: "2001:db8::1",
        username: "me",
        port: 2222,
        absolutePath: "/work/app.ts",
        zedScheme: "zed-preview",
      }),
    ).toBe("zed-preview://ssh/me@[2001:db8::1]:2222/work/app.ts");

    expect(
      buildRemoteOpenUrl({
        editor: "zed",
        host: "[2001:db8::1]",
        port: 22,
        absolutePath: "/work/app.ts",
        zedScheme: "zed-nightly",
      }),
    ).toBe("zed-nightly://ssh/[2001:db8::1]/work/app.ts");

    expect(
      buildRemoteOpenUrl({
        editor: "idea",
        host: "2001:db8::1",
        username: "me",
        port: 2222,
        absolutePath: "/work/project",
      }),
    ).toBe(
      "jetbrains://gateway/ssh/environment?h=2001%3Adb8%3A%3A1&launchIde=true&ideHint=IU&projectHint=%2Fwork%2Fproject&u=me&p=2222",
    );
  });

  it("encodes VS Code custom port authority as hex JSON and ignores orphan columns", () => {
    const url = buildRemoteOpenUrl({
      editor: "vscode",
      host: "sol",
      username: "me",
      port: 2222,
      absolutePath: "/work/app.ts",
      isFile: true,
      line: 12,
      column: 5,
    });
    expect(url).toMatch(/^vscode:\/\/vscode-remote\/ssh-remote\+[0-9a-f]+\/work\/app\.ts:12:5$/);
    const authority = decodeURIComponent(new URL(url ?? "").pathname.split("/")[1] ?? "");
    const hex = authority.split("+")[1] ?? "";
    const decoded = JSON.parse(
      new TextDecoder().decode(
        new Uint8Array(hex.match(/../g)!.map((byte) => Number.parseInt(byte, 16))),
      ),
    );
    expect(decoded).toEqual({ hostName: "sol", user: "me", port: 2222 });

    expect(
      buildRemoteOpenUrl({
        editor: "vscode",
        host: "sol",
        absolutePath: "/work/app.ts",
        isFile: true,
        column: 9,
      }),
    ).toBe("vscode://vscode-remote/ssh-remote+sol/work/app.ts:1:1");
  });

  it("returns undefined for unsafe SSH hosts or usernames", () => {
    expect(
      buildRemoteOpenUrl({ editor: "zed", host: "-oProxyCommand=id", absolutePath: "/work/a.ts" }),
    ).toBeUndefined();
    expect(
      buildRemoteOpenUrl({
        editor: "vscode",
        host: "sol",
        username: "user:secret",
        absolutePath: "/work/a.ts",
      }),
    ).toBeUndefined();
  });

  it("normalizes Windows drive paths consistently for Zed", () => {
    expect(
      buildRemoteOpenUrl({ editor: "zed", host: "sol", absolutePath: "C:\\Users\\theo" }),
    ).toBe("zed://ssh/sol/Users/theo");
    expect(buildRemoteOpenUrl({ editor: "zed", host: "sol", absolutePath: "/C:/project" })).toBe(
      "zed://ssh/sol/project",
    );
    expect(
      buildRemoteOpenUrl({ editor: "zed", host: "sol", absolutePath: "D:\\repo\\my file.ts" }),
    ).toBe("zed://ssh/sol/D:/repo/my%20file.ts");
    expect(
      buildRemoteOpenUrl({ editor: "zed", host: "sol", absolutePath: "/d:/repo/file.ts" }),
    ).toBe("zed://ssh/sol/D:/repo/file.ts");
  });
});

describe("buildZedSshCliTargets", () => {
  it("prepends the remote project root when opening a file inside it", () => {
    expect(
      buildZedSshCliTargets({
        host: "sol",
        username: "me",
        port: 2222,
        absolutePath: "/work/project/src/index.ts",
        isFile: true,
        line: 10,
        column: 3,
        projectRoot: "/work/project",
      }),
    ).toEqual([
      "ssh://me@sol:2222/work/project",
      "ssh://me@sol:2222/work/project/src/index.ts:10:3",
    ]);
  });

  it("returns only the target URL for directories, matching roots, or non-ancestor roots", () => {
    expect(
      buildZedSshCliTargets({
        host: "sol",
        absolutePath: "/work/project",
        isFile: false,
        projectRoot: "/work",
      }),
    ).toEqual(["ssh://sol/work/project"]);

    expect(
      buildZedSshCliTargets({
        host: "sol",
        absolutePath: "/work/project-other/file.ts",
        isFile: true,
        projectRoot: "/work/project",
      }),
    ).toEqual(["ssh://sol/work/project-other/file.ts"]);
  });

  it("returns undefined for unsafe SSH hosts or usernames", () => {
    expect(
      buildZedSshCliTargets({ host: "-oProxyCommand=id", absolutePath: "/work/a.ts" }),
    ).toBeUndefined();
    expect(
      buildZedSshCliTargets({
        host: "sol",
        username: "-oProxyCommand=id",
        absolutePath: "/work/a.ts",
      }),
    ).toBeUndefined();
  });
});

describe("RemoteOpenTarget schema", () => {
  const decode = Schema.decodeUnknownSync(RemoteOpenTarget);

  it("accepts valid optional SSH ports and rejects out-of-range ports", () => {
    expect(
      decode({ kind: "tailscale", host: "sol.tail1234.ts.net", username: "me", port: 2222 }),
    ).toEqual({ kind: "tailscale", host: "sol.tail1234.ts.net", username: "me", port: 2222 });
    expect(() => decode({ kind: "mdns", host: "sol.local", port: 0 })).toThrow();
    expect(() => decode({ kind: "mdns", host: "sol.local", port: 70000 })).toThrow();
  });
});
