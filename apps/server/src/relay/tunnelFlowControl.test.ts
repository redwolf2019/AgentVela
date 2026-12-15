import {
  MIN_TUNNEL_MAX_FRAME_BYTES,
  type TunnelNegotiatedCapabilities,
} from "@t3tools/contracts/agentVelaRelay";
import { expect, it } from "@effect/vitest";
import {
  createTunnelCreditWindow,
  type RelayTunnelFrame,
} from "@t3tools/shared/relayTunnelProtocol";

import {
  type LocalFlowControlHost,
  type LocalStreamFlowState,
  LocalStreamAbortedError,
  sendLocalDataChunked,
} from "./tunnelFlowControl.ts";

const negotiated: TunnelNegotiatedCapabilities = {
  protocolVersion: 1,
  maxFrameBytes: MIN_TUNNEL_MAX_FRAME_BYTES,
  heartbeatIntervalMs: 20_000,
  heartbeatTimeoutMs: 60_000,
  initialStreamWindowBytes: MIN_TUNNEL_MAX_FRAME_BYTES,
  compression: false,
};

// A microtask spin starves the test timeout too, so cap activity checks to end it.
const SPIN_GUARD_CHECKS = 1_000;

function makeTunnel() {
  const frames: RelayTunnelFrame[] = [];
  const waiters = new Set<() => void>();
  let active = true;
  let activeChecks = 0;
  let waiterAdded: (() => void) | undefined;
  const host: LocalFlowControlHost = {
    negotiated,
    isStreamActive: () => active && ++activeChecks < SPIN_GUARD_CHECKS,
    sendFrame: (frame) => frames.push(frame),
    addCreditWaiter: (_streamId, wake) => {
      waiters.add(wake);
      waiterAdded?.();
      return () => waiters.delete(wake);
    },
  };
  const wakeAll = () => {
    for (const wake of Array.from(waiters)) wake();
  };
  return {
    host,
    frames,
    waiters,
    nextWaiter: () =>
      new Promise<void>((resolve) => {
        waiterAdded = resolve;
      }),
    grantCredit: (stream: LocalStreamFlowState, bytes: number) => {
      stream.sendWindow = {
        ...stream.sendWindow,
        sendAvailableBytes: stream.sendWindow.sendAvailableBytes + bytes,
      };
      wakeAll();
    },
    closeSession: () => {
      active = false;
      wakeAll();
    },
  };
}

function wsStream(sendAvailableBytes: number): LocalStreamFlowState {
  const window = createTunnelCreditWindow(negotiated.initialStreamWindowBytes);
  return {
    streamId: 1,
    kind: "ws",
    sendWindow: { ...window, sendAvailableBytes },
    recvWindow: window,
  };
}

it("parks a WebSocket frame larger than the remaining send window until enough credit arrives", async () => {
  const tunnel = makeTunnel();
  const stream = wsStream(100);

  const sent = sendLocalDataChunked(tunnel.host, stream, new Uint8Array(500), false, true);

  expect(tunnel.waiters.size).toBe(1);

  const reparked = tunnel.nextWaiter();
  tunnel.grantCredit(stream, 200);
  await reparked;
  expect(tunnel.frames).toEqual([]);

  tunnel.grantCredit(stream, 300);
  await sent;
  expect(tunnel.frames).toHaveLength(1);
  expect(tunnel.frames[0]).toMatchObject({ type: "data", streamId: 1, wsText: true });
  expect(stream.sendWindow.sendAvailableBytes).toBe(100);
  expect(tunnel.waiters.size).toBe(0);
});

it("rejects a parked WebSocket frame when the session closes", async () => {
  const tunnel = makeTunnel();
  const stream = wsStream(100);

  const sent = sendLocalDataChunked(tunnel.host, stream, new Uint8Array(500), false, false);
  tunnel.closeSession();

  const error = await sent.then(
    () => undefined,
    (cause: unknown) => cause,
  );
  expect(error).toBeInstanceOf(LocalStreamAbortedError);
  expect(error).toMatchObject({ code: "offline" });
  expect(tunnel.frames).toEqual([]);
});
