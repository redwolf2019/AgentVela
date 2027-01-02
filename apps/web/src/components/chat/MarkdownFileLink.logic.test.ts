import { EnvironmentId } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";

import {
  canOpenMarkdownFileInEditor,
  shouldUseMarkdownFileBrowserPrimaryAction,
} from "./MarkdownFileLink.logic";

it("opens PDFs in the file panel and uses the browser only when no other destination exists", () => {
  expect(
    shouldUseMarkdownFileBrowserPrimaryAction({
      canOpenInEditor: true,
      canOpenInBrowser: true,
      canOpenInPanel: true,
    }),
  ).toBe(false);
  expect(
    shouldUseMarkdownFileBrowserPrimaryAction({
      canOpenInEditor: false,
      canOpenInBrowser: true,
      canOpenInPanel: true,
    }),
  ).toBe(false);
  expect(
    shouldUseMarkdownFileBrowserPrimaryAction({
      canOpenInEditor: false,
      canOpenInBrowser: true,
      canOpenInPanel: false,
    }),
  ).toBe(true);
});

it("enables editor opening for local-exec with host access and remote-links with remote editors", () => {
  const environmentId = EnvironmentId.make("env-1");
  expect(
    canOpenMarkdownFileInEditor({
      environmentId,
      remoteOpenMode: "local-exec",
      isRemoteOpenResolved: true,
      canOperateHost: true,
      remoteCapableEditors: [],
    }),
  ).toBe(true);
  expect(
    canOpenMarkdownFileInEditor({
      environmentId,
      remoteOpenMode: "local-exec",
      isRemoteOpenResolved: true,
      canOperateHost: false,
      remoteCapableEditors: ["zed"],
    }),
  ).toBe(false);
  expect(
    canOpenMarkdownFileInEditor({
      environmentId,
      remoteOpenMode: "remote-links",
      isRemoteOpenResolved: true,
      canOperateHost: false,
      remoteCapableEditors: ["zed"],
    }),
  ).toBe(true);
  expect(
    canOpenMarkdownFileInEditor({
      environmentId,
      remoteOpenMode: "remote-links",
      isRemoteOpenResolved: true,
      canOperateHost: true,
      remoteCapableEditors: [],
    }),
  ).toBe(false);
  expect(
    canOpenMarkdownFileInEditor({
      environmentId,
      remoteOpenMode: "remote-unavailable",
      isRemoteOpenResolved: true,
      canOperateHost: true,
      remoteCapableEditors: ["zed"],
    }),
  ).toBe(false);
  expect(
    canOpenMarkdownFileInEditor({
      environmentId,
      remoteOpenMode: "remote-links",
      isRemoteOpenResolved: false,
      canOperateHost: true,
      remoteCapableEditors: ["zed"],
    }),
  ).toBe(false);
});
