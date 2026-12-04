import type { HostRelayStatus } from "@t3tools/contracts/agentVelaRelay";
import { getTranslationsSnapshot } from "gt-react";
import { expect, it } from "vite-plus/test";

import { setActiveLocale } from "../i18n/messages";
import { hostRelayStatusToCloudLinkState } from "./cloudLinkState";

function linkedStatus(lastError: string | null): HostRelayStatus {
  return {
    linked: true,
    relayUrl: null,
    relayIssuer: null,
    userId: null,
    endpoint: null,
    tunnel: {
      state: "disconnected",
      runId: null,
      rttMs: null,
      activeStreams: 0,
      connectedAt: null,
      lastError,
      compression: true,
    },
  };
}

async function useGermanMessages() {
  await getTranslationsSnapshot("de");
  setActiveLocale("de");
  return {
    [Symbol.dispose]() {
      setActiveLocale("en");
    },
  };
}

it("explains a disconnected tunnel in the UI language", async () => {
  using _locale = await useGermanMessages();

  expect(hostRelayStatusToCloudLinkState(linkedStatus(null)).reachability).toMatchObject({
    reason: "Der Tunnel ist getrennt.",
    fix: "Verbinde den Tunnel des Hosts neu oder prüfe die Netzwerkerreichbarkeit.",
  });
});

it("shows the host's own tunnel error unchanged", async () => {
  using _locale = await useGermanMessages();

  expect(
    hostRelayStatusToCloudLinkState(linkedStatus("Tunnel handshake timed out {code}")).reachability,
  ).toMatchObject({ reason: "Tunnel handshake timed out {code}" });
});
