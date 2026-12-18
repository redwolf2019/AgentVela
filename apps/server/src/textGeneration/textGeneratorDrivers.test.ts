import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Stream from "effect/Stream";
import { expect, vi } from "vite-plus/test";

import { TEXT_GENERATOR_DRIVERS } from "./textGeneratorDrivers.ts";

const connection = { baseUrl: "https://api.test/v1", label: "Test API", apiKey: "secret" };

function sseResponse(chunks: ReadonlyArray<string>, keepOpen = false) {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      if (!keepOpen) controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { "content-type": "text/event-stream; charset=utf-8" },
  });
}

it.effect.each([
  {
    kind: "openaiCompatible" as const,
    chunks: [
      "retry: 1000\n\n",
      'data: {"choices":[{"delta":{"role":"assistant","content":""},"finish_reason":null}]}\n\n',
      'data: {"choices":[{"delta":{"content":"    "},"finish_reason":null}]}\n\n',
      'data: {"choices":[{"delta":{"content":"const x = 1;"},"finish_reason":null}]}\n\n',
      'data: {"choices":[{"delta":{"content":"\\n"},"finish_reason":null}]}\n\n',
      'data: {"choices":[],"usage":{"total_tokens":4}}\n\n',
      'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
    ],
  },
  {
    kind: "anthropic" as const,
    chunks: [
      'event: message_start\ndata: {"type":"message_start","message":{"stop_reason":null}}\n\n',
      'event: ping\ndata: {"type":"ping"}\n\n',
      'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"thinking_delta","thinking":"hmm"}}\n\n',
      'event: content_block_start\ndata: {"type":"content_block_start","content_block":{"type":"text","text":"    "}}\n\n',
      'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"const x = 1;"}}\n\n',
      'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"\\n"}}\n\n',
      'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"}}\n\n',
      'event: message_stop\ndata: {"type":"message_stop"}\n\n',
    ],
  },
])(
  "$kind streams SSE tokens, preserves Markdown whitespace, and aborts open streams at end",
  ({ kind, chunks }) =>
    Effect.gen(function* () {
      let aborted = false;
      const upstream = vi.fn<typeof fetch>(async (_url, init) => {
        expect(JSON.parse(String(init?.body)).stream).toBe(true);
        expect(new Headers(init?.headers).get("accept")).toBe(
          "text/event-stream, application/json",
        );
        init?.signal?.addEventListener("abort", () => {
          aborted = true;
        });
        return sseResponse(chunks, true);
      });
      const collected = yield* TEXT_GENERATOR_DRIVERS[kind]
        .generateStream(connection, "translator", "source", "Translate.")
        .pipe(
          Stream.runCollect,
          Effect.provide(FetchHttpClient.layer),
          Effect.provideService(FetchHttpClient.Fetch, upstream),
        );
      expect(collected).toEqual(["    ", "const x = 1;", "\n"]);
      expect(collected.join("")).toBe("    const x = 1;\n");
      expect(aborted).toBe(true);
    }),
);

it.effect.each([
  { kind: "openaiCompatible" as const, reason: "length", expected: "output limit" },
  { kind: "openaiCompatible" as const, reason: "content_filter", expected: "declined" },
  { kind: "anthropic" as const, reason: "max_tokens", expected: "output limit" },
  {
    kind: "anthropic" as const,
    reason: "model_context_window_exceeded",
    expected: "output limit",
  },
  { kind: "anthropic" as const, reason: "refusal", expected: "declined" },
])("$kind rejects SSE streams ending with $reason", ({ kind, reason, expected }) =>
  Effect.gen(function* () {
    const chunks =
      kind === "openaiCompatible"
        ? [
            `data: {"choices":[{"delta":{"content":"partial"},"finish_reason":${JSON.stringify(reason)}}]}\n\n`,
            "data: [DONE]\n\n",
          ]
        : [
            'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"partial"}}\n\n',
            `event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":${JSON.stringify(reason)}}}\n\n`,
            'event: message_stop\ndata: {"type":"message_stop"}\n\n',
          ];
    const failure = yield* TEXT_GENERATOR_DRIVERS[kind]
      .generateStream(connection, "translator", "source")
      .pipe(
        Stream.runCollect,
        Effect.provide(FetchHttpClient.layer),
        Effect.provideService(FetchHttpClient.Fetch, async () => sseResponse(chunks)),
        Effect.flip,
      );
    expect(failure.detail).toContain(expected);
  }),
);

it.effect.each(["openaiCompatible", "anthropic"] as const)(
  "%s fails on inline SSE error events, premature EOF, and whitespace-only output",
  (kind) =>
    Effect.gen(function* () {
      const errorChunks =
        kind === "openaiCompatible"
          ? ['data: {"error":{"message":"Upstream overloaded"}}\n\n']
          : [
              'event: error\ndata: {"type":"error","error":{"type":"overloaded_error","message":"Upstream overloaded"}}\n\n',
            ];
      const inlineError = yield* TEXT_GENERATOR_DRIVERS[kind]
        .generateStream(connection, "translator", "source")
        .pipe(
          Stream.runCollect,
          Effect.provide(FetchHttpClient.layer),
          Effect.provideService(FetchHttpClient.Fetch, async () => sseResponse(errorChunks)),
          Effect.flip,
        );
      expect(inlineError.detail).toContain("Upstream overloaded");

      const truncatedChunks =
        kind === "openaiCompatible"
          ? ['data: {"choices":[{"delta":{"content":"partial"},"finish_reason":null}]}\n\n']
          : [
              'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"partial"}}\n\n',
            ];
      const truncated = yield* TEXT_GENERATOR_DRIVERS[kind]
        .generateStream(connection, "translator", "source")
        .pipe(
          Stream.runCollect,
          Effect.provide(FetchHttpClient.layer),
          Effect.provideService(FetchHttpClient.Fetch, async () => sseResponse(truncatedChunks)),
          Effect.flip,
        );
      expect(truncated.detail).toContain("ended the response early");

      const blankChunks =
        kind === "openaiCompatible"
          ? [
              'data: {"choices":[{"delta":{"content":"   "},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
            ]
          : [
              'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"   "}}\n\n',
              'event: message_stop\ndata: {"type":"message_stop"}\n\n',
            ];
      const blank = yield* TEXT_GENERATOR_DRIVERS[kind]
        .generateStream(connection, "translator", "source")
        .pipe(
          Stream.runCollect,
          Effect.provide(FetchHttpClient.layer),
          Effect.provideService(FetchHttpClient.Fetch, async () => sseResponse(blankChunks)),
          Effect.flip,
        );
      expect(blank.detail).toContain("returned no text");
    }),
);

it.effect.each([
  {
    kind: "openaiCompatible" as const,
    reply: { choices: [{ finish_reason: "stop", message: { content: "JSON reply" } }] },
  },
  {
    kind: "anthropic" as const,
    reply: { stop_reason: "end_turn", content: [{ type: "text", text: "JSON reply" }] },
  },
])("$kind falls back when a streaming request receives application/json", ({ kind, reply }) =>
  Effect.gen(function* () {
    const collected = yield* TEXT_GENERATOR_DRIVERS[kind]
      .generateStream(connection, "translator", "source")
      .pipe(
        Stream.runCollect,
        Effect.provide(FetchHttpClient.layer),
        Effect.provideService(FetchHttpClient.Fetch, async () => Response.json(reply)),
      );
    expect(collected).toEqual(["JSON reply"]);
  }),
);

it.effect.each(["openaiCompatible", "anthropic"] as const)(
  "%s preserves Markdown indentation and trailing newlines in unary translations",
  (kind) =>
    Effect.gen(function* () {
      const text = "    const answer = 42;\n";
      const reply =
        kind === "anthropic"
          ? { content: [{ type: "text", text }] }
          : { choices: [{ message: { content: text } }] };
      const result = yield* TEXT_GENERATOR_DRIVERS[kind]
        .generate(
          { baseUrl: "https://api.test", label: "test", apiKey: "" },
          "translator",
          "source",
          "Translate to English.",
        )
        .pipe(
          Effect.provide(FetchHttpClient.layer),
          Effect.provideService(FetchHttpClient.Fetch, async () => Response.json(reply)),
        );
      expect(result).toBe(text);
    }),
);

it.effect.each([
  { kind: "anthropic", reason: "model_context_window_exceeded", error: "limit" },
  { kind: "anthropic", reason: "refusal", error: "complete" },
  { kind: "openaiCompatible", reason: "content_filter", error: "complete" },
] as const)("$kind rejects unary partial output after $reason", ({ kind, reason, error }) =>
  Effect.gen(function* () {
    const reply =
      kind === "anthropic"
        ? { stop_reason: reason, content: [{ type: "text", text: "partial" }] }
        : { choices: [{ finish_reason: reason, message: { content: "partial" } }] };
    const result = yield* TEXT_GENERATOR_DRIVERS[kind]
      .generate(
        { baseUrl: "https://api.test", label: "test", apiKey: "" },
        "translator",
        "text",
        "Translate.",
      )
      .pipe(
        Effect.provide(FetchHttpClient.layer),
        Effect.provideService(FetchHttpClient.Fetch, async () => Response.json(reply)),
        Effect.flip,
      );
    expect(result.detail).toContain(error);
  }),
);

it.effect("HTTP error detail does not split an emoji at the cutoff", () =>
  Effect.gen(function* () {
    const prefix = "a".repeat(299);
    const upstream: typeof fetch = async () =>
      Response.json({ error: { message: `${prefix}🚀` } }, { status: 400 });
    const failure = yield* TEXT_GENERATOR_DRIVERS.openaiCompatible
      .listModels({ baseUrl: "https://api.test/v1", apiKey: "", label: "Test API" })
      .pipe(
        Effect.provide(FetchHttpClient.layer),
        Effect.provideService(FetchHttpClient.Fetch, upstream),
        Effect.flip,
      );

    expect(failure.detail).toBe(`Test API returned HTTP 400: ${prefix}`);
  }),
);
