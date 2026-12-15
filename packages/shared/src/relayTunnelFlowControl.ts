// @effect-diagnostics globalTimers:off nodeBuiltinImport:off - Credit waits use bounded Promise deadlines keyed to WINDOW_UPDATE frames; payloads deflate via node:zlib.
import * as NodeZlib from "node:zlib";

import type { TunnelNegotiatedCapabilities } from "@t3tools/contracts/agentVelaRelay";
import * as Schema from "effect/Schema";

import {
  consumeSendCredit,
  type RelayTunnelFrame,
  type TunnelCreditWindow,
} from "./relayTunnelProtocol.ts";

const FRAME_HEADER_ALLOWANCE = 64;
const MIN_COMPRESSIBLE_BYTES = 512;
const CREDIT_WAIT_TIMEOUT_MS = 30_000;

export class TunnelSendError extends Schema.TaggedError<
  TunnelSendError,
  { readonly brand: unique symbol }
>()("TunnelSendError", {
  code: Schema.Literals(["offline", "timed_out", "reset", "protocol_error"]),
  message: Schema.String,
}) {}

export interface TunnelSendStream {
  readonly streamId: number;
  readonly kind: "http" | "ws";
  sendWindow: TunnelCreditWindow;
}

export interface TunnelSendHost {
  readonly negotiated: TunnelNegotiatedCapabilities;
  readonly isStreamActive: (streamId: number) => boolean;
  readonly sendFrame: (frame: RelayTunnelFrame) => void;
  readonly addCreditWaiter: (streamId: number, wake: () => void) => () => void;
}

function compressIfSmaller(
  payload: Uint8Array,
  compressionEnabled: boolean,
): { readonly bytes: Uint8Array; readonly compressed: boolean } {
  if (!compressionEnabled || payload.byteLength < MIN_COMPRESSIBLE_BYTES) {
    return { bytes: payload, compressed: false };
  }
  const deflated = NodeZlib.deflateRawSync(payload);
  if (deflated.byteLength >= payload.byteLength) {
    return { bytes: payload, compressed: false };
  }
  return {
    bytes: new Uint8Array(deflated.buffer, deflated.byteOffset, deflated.byteLength),
    compressed: true,
  };
}

function maxChunkPayload(host: TunnelSendHost): number {
  return Math.max(1024, host.negotiated.maxFrameBytes - FRAME_HEADER_ALLOWANCE);
}

function waitForSendCredit(
  host: TunnelSendHost,
  stream: TunnelSendStream,
  requiredBytes: number,
  signal?: AbortSignal,
): Promise<void> {
  if (stream.sendWindow.sendAvailableBytes >= requiredBytes) {
    return Promise.resolve();
  }
  return new Promise<void>((resolve, reject) => {
    let removeWaiter = (): void => undefined;
    const cleanup = () => {
      clearTimeout(deadline);
      signal?.removeEventListener("abort", onAbort);
      removeWaiter();
    };
    const deadline = setTimeout(() => {
      cleanup();
      reject(new TunnelSendError({ code: "timed_out", message: "Stream send window stalled" }));
    }, CREDIT_WAIT_TIMEOUT_MS);
    const onAbort = () => {
      cleanup();
      reject(
        new TunnelSendError({ code: "reset", message: "Stream aborted while waiting for credit" }),
      );
    };
    const wake = () => {
      cleanup();
      resolve();
    };
    removeWaiter = host.addCreditWaiter(stream.streamId, wake);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

async function awaitCreditForActiveStream(
  host: TunnelSendHost,
  stream: TunnelSendStream,
  requiredBytes: number,
  signal?: AbortSignal,
): Promise<void> {
  await waitForSendCredit(host, stream, requiredBytes, signal);
  if (!host.isStreamActive(stream.streamId)) {
    throw new TunnelSendError({ code: "offline", message: "Stream closed" });
  }
}

function spendCredit(stream: TunnelSendStream, bytes: number): void {
  const nextWindow = consumeSendCredit(stream.sendWindow, bytes);
  if (!nextWindow) {
    throw new TunnelSendError({ code: "protocol_error", message: "Send credit window depleted" });
  }
  stream.sendWindow = nextWindow;
}

async function sendWsMessage(
  host: TunnelSendHost,
  stream: TunnelSendStream,
  data: Uint8Array,
  endStream: boolean,
  wsText: boolean,
  signal?: AbortSignal,
): Promise<void> {
  const prepared = compressIfSmaller(data, host.negotiated.compression);
  if (prepared.bytes.byteLength > maxChunkPayload(host)) {
    throw new TunnelSendError({
      code: "protocol_error",
      message: `WebSocket payload (${prepared.bytes.byteLength}) exceeds maxFrameBytes`,
    });
  }
  while (stream.sendWindow.sendAvailableBytes < prepared.bytes.byteLength) {
    await awaitCreditForActiveStream(host, stream, prepared.bytes.byteLength, signal);
  }
  spendCredit(stream, prepared.bytes.byteLength);
  host.sendFrame({
    type: "data",
    streamId: stream.streamId,
    payload: prepared.bytes,
    endStream,
    compressed: prepared.compressed,
    wsText,
  });
}

export async function sendTunnelData(
  host: TunnelSendHost,
  stream: TunnelSendStream,
  data: Uint8Array,
  endStream: boolean,
  wsText: boolean,
  signal?: AbortSignal,
): Promise<void> {
  if (stream.kind === "ws") {
    await sendWsMessage(host, stream, data, endStream, wsText, signal);
    return;
  }
  let offset = 0;
  while (offset < data.byteLength) {
    await awaitCreditForActiveStream(host, stream, 1, signal);
    const sliceLen = Math.min(
      maxChunkPayload(host),
      stream.sendWindow.sendAvailableBytes,
      data.byteLength - offset,
    );
    const slice = data.subarray(offset, offset + sliceLen);
    offset += sliceLen;
    const prepared = compressIfSmaller(slice, host.negotiated.compression);
    spendCredit(stream, prepared.bytes.byteLength);
    host.sendFrame({
      type: "data",
      streamId: stream.streamId,
      payload: prepared.bytes,
      endStream: endStream && offset >= data.byteLength,
      compressed: prepared.compressed,
      wsText: false,
    });
  }
}
