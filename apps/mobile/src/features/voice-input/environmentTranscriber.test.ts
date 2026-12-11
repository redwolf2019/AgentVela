import { VOICE_RECORDING_LIMIT_SECONDS } from "@t3tools/client-runtime/voice-input";
import type { SpeechPcm } from "@t3tools/shared/speech";
import { expect, it, vi } from "vite-plus/test";
import { createEnvironmentTranscriber } from "./environmentTranscriber";

it("never uploads a recording whose grant changed while the phone decoded it", async () => {
  let grant = 1;
  const decoding = Promise.withResolvers<void>();
  const decoded = Promise.withResolvers<Uint8Array>();
  const upload = vi.fn(async () => "hello");
  const transcriber = createEnvironmentTranscriber({
    canSend: () => grant === 1,
    prepare: async () => "en",
    decode: () => {
      decoding.resolve();
      return decoded.promise;
    },
    upload,
  });
  const options = { signal: new AbortController().signal };
  const recording = await transcriber.prepare(options);
  const transcription = recording.transcribe("file:///draft.m4a", options);
  await decoding.promise;
  grant++;
  decoded.resolve(new Uint8Array([0, 128, 0, 64]));
  await expect(transcription).rejects.toMatchObject({ code: "cancelled" });
  expect(upload).not.toHaveBeenCalled();
});

it("uploads the decoded 16-bit samples only after the recording is finished", async () => {
  const upload = vi.fn(async (pcm: SpeechPcm) => {
    expect(pcm).toEqual({ s16le: new Uint8Array([0, 128, 0, 64]) });
    return "hello";
  });
  const ready = Promise.withResolvers<string>();
  const transcriber = createEnvironmentTranscriber({
    canSend: () => true,
    prepare: () => ready.promise,
    decode: async () => new Uint8Array([255, 0, 128, 0, 64, 255]).subarray(1, 5),
    upload,
  });
  const options = { signal: new AbortController().signal };
  const recording = await transcriber.prepare(options);
  const starting = recording.start?.("file:///draft.m4a", options);
  expect(upload).not.toHaveBeenCalled();
  ready.resolve("en");
  await starting;
  expect(recording.locale).toBe("en");
  expect(upload).not.toHaveBeenCalled();
  await expect(recording.transcribe("file:///draft.m4a", options)).resolves.toBe("hello");
});

it("trims at most one second of recorder padding and rejects longer recordings", async () => {
  const limit = 16_000 * VOICE_RECORDING_LIMIT_SECONDS;
  const padded = new Uint8Array((limit + 16_000 + 1) * 2);
  padded[(limit - 1) * 2 + 1] = 64;
  let bytes = padded.subarray(0, -2);
  const upload = vi.fn(async (pcm: SpeechPcm) => {
    expect("s16le" in pcm).toBe(true);
    if (!("s16le" in pcm)) throw new Error("Expected 16-bit PCM");
    expect(pcm.s16le.byteLength).toBe(limit * 2);
    expect(
      new DataView(pcm.s16le.buffer, pcm.s16le.byteOffset, pcm.s16le.byteLength).getInt16(
        pcm.s16le.byteLength - 2,
        true,
      ),
    ).toBe(16384);
    return "hello";
  });
  const options = { signal: new AbortController().signal };
  const recording = await createEnvironmentTranscriber({
    canSend: () => true,
    prepare: async () => "en",
    decode: async () => bytes,
    upload,
  }).prepare(options);
  await expect(recording.transcribe("file:///padded.m4a", options)).resolves.toBe("hello");
  bytes = padded;
  await expect(recording.transcribe("file:///too-long.m4a", options)).rejects.toThrow(
    "This recording couldn’t be read. Try recording again.",
  );
  expect(upload).toHaveBeenCalledOnce();
});
