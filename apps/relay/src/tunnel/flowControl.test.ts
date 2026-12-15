import {
  MIN_TUNNEL_MAX_FRAME_BYTES,
  type TunnelNegotiatedCapabilities,
} from "@t3tools/contracts/agentVelaRelay";
import { expect, it } from "@effect/vitest";
import {
  createTunnelCreditWindow,
  type RelayTunnelFrame,
} from "@t3tools/shared/relayTunnelProtocol";

import type { ActiveStreamController } from "./codec.ts";
import { type FlowControlHost, sendStreamDataChunked } from "./flowControl.ts";

const negotiated: TunnelNegotiatedCapabilities = {
  protocolVersion: 1,
  maxFrameBytes: MIN_TUNNEL_MAX_FRAME_BYTES,
  heartbeatIntervalMs: 20_000,
  heartbeatTimeoutMs: 60_000,
  initialStreamWindowBytes: MIN_TUNNEL_MAX_FRAME_BYTES,
  compression: false,
};

// A microtask spin starves the test timeout too, so cap open checks to end it.
const SPIN_GUARD_CHECKS = 1_000;
const STREAM_ID = 1;

function makeTunnel() {
  const frames: RelayTunnelFrame[] = [];
  const creditNotifyHooks = new Map<number, Set<() => void>>();
  let openChecks = 0;
  const host: FlowControlHost = {
    negotiated,
    isStreamOpen: () => ++openChecks < SPIN_GUARD_CHECKS,
    sendFrame: (frame) => frames.push(frame),
    creditNotifyHooks,
  };
  const hooks = () => creditNotifyHooks.get(STREAM_ID) ?? new Set<() => void>();
  return {
    host,
    frames,
    hookCount: () => hooks().size,
    grantCredit: (stream: ActiveStreamController, bytes: number) => {
      stream.sendWindow = {
        ...stream.sendWindow,
        sendAvailableBytes: stream.sendWindow.sendAvailableBytes + bytes,
      };
      for (const wake of Array.from(hooks())) wake();
    },
  };
}

function wsStream(sendAvailableBytes: number): ActiveStreamController {
  const window = createTunnelCreditWindow(negotiated.initialStreamWindowBytes);
  return {
    streamId: STREAM_ID,
    kind: "ws",
    sendWindow: { ...window, sendAvailableBytes },
    recvWindow: window,
    notifyCredit: () => undefined,
    onFrame: () => undefined,
    onForceClose: () => undefined,
  };
}

it("parks a WebSocket frame larger than the remaining send window until enough credit arrives", async () => {
  const tunnel = makeTunnel();
  const stream = wsStream(100);

  const sent = sendStreamDataChunked(tunnel.host, stream, new Uint8Array(500), false, true);

  expect(tunnel.hookCount()).toBe(1);

  tunnel.grantCredit(stream, 500);
  await sent;
  expect(tunnel.frames).toHaveLength(1);
  expect(tunnel.frames[0]).toMatchObject({ type: "data", streamId: STREAM_ID, wsText: true });
  expect(stream.sendWindow.sendAvailableBytes).toBe(100);
  expect(tunnel.hookCount()).toBe(0);
});
