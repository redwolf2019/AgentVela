import * as Effect from "effect/Effect";
import * as Sse from "effect/encoding/Sse";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import {
  FetchHttpClient,
  HttpClient,
  HttpClientRequest,
  type HttpClientResponse,
} from "effect/http";

/** Where a text generator is reached, with its key already read from wherever settings keep it. */
export interface TextGeneratorConnection {
  readonly baseUrl: string;
  readonly apiKey: string;
  /** Names the generator in errors, such as its label or host. */
  readonly label: string;
}

/** Why a model API call failed, worded for the person who configured it. */
export class TextGeneratorRequestError extends Schema.TaggedError<TextGeneratorRequestError>()(
  "TextGeneratorRequestError",
  { detail: Schema.String, cause: Schema.optional(Schema.Defect()) },
) {}

export const GENERATE_TIMEOUT = "2 minutes";
export const LIST_MODELS_TIMEOUT = "25 seconds";
const MAX_ERROR_DETAIL_LENGTH = 300;
const MAX_SSE_EVENT_SIZE = 256 * 1024;

const ApiErrorBody = Schema.Struct({
  error: Schema.Struct({ message: Schema.String }),
});
const decodeApiErrorBody = Schema.decodeUnknownOption(ApiErrorBody);
const decodeJsonUnknown = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Unknown));

const truncateDetail = (message: string | undefined) => {
  const trimmed = message?.trim();
  const end =
    (trimmed?.codePointAt(MAX_ERROR_DETAIL_LENGTH - 1) ?? 0) > 0xffff
      ? MAX_ERROR_DETAIL_LENGTH - 1
      : MAX_ERROR_DETAIL_LENGTH;
  return trimmed?.slice(0, end);
};

const describeStatus = (label: string, status: number, message: string | undefined) => {
  const reason =
    status === 401 || status === 403
      ? "rejected the API key"
      : status === 404
        ? "couldn't find that model or endpoint"
        : status === 429
          ? "is rate-limiting requests"
          : `returned HTTP ${status}`;
  const detail = truncateDetail(message);
  return `${label} ${reason}${detail ? `: ${detail}` : "."}`;
};

export const endpoint = (connection: TextGeneratorConnection, path: string) => {
  const url = new URL(connection.baseUrl);
  // The settings schema accepts a trailing empty "?" or "#"; drop them so the path lands in the pathname.
  url.search = "";
  url.hash = "";
  url.pathname = `${url.pathname.replace(/\/+$/, "")}${path}`;
  return url.toString();
};

const executeRequest = Effect.fn("TextGenerator.executeRequest")(function* (
  label: string,
  request: HttpClientRequest.HttpClientRequest,
) {
  const http = yield* HttpClient.HttpClient;
  const response: HttpClientResponse.HttpClientResponse = yield* http.execute(request).pipe(
    // A redirect could carry the key to another origin.
    Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
    Effect.provideService(HttpClient.TracerPropagationEnabled, false),
    Effect.mapError(
      (cause) =>
        new TextGeneratorRequestError({
          detail: `Couldn't reach ${label}. Check the base URL and your connection.`,
          cause,
        }),
    ),
  );
  if (response.status < 200 || response.status >= 300) {
    const body = yield* response.json.pipe(Effect.orElseSucceed((): unknown => undefined));
    const message = decodeApiErrorBody(body).pipe((option) =>
      option._tag === "Some" ? option.value.error.message : undefined,
    );
    return yield* new TextGeneratorRequestError({
      detail: describeStatus(label, response.status, message),
    });
  }
  return response;
});

export const decodeReply = <S extends Schema.Top>(label: string, schema: S, value: unknown) =>
  Schema.decodeUnknownEffect(schema)(value).pipe(
    Effect.mapError(
      (cause) =>
        new TextGeneratorRequestError({
          detail: `${label} returned a reply AgentVela couldn't read.`,
          cause,
        }),
    ),
  );

/** Sends a request and decodes a 2xx JSON body; anything else becomes a readable error. */
export const sendJson = Effect.fn("TextGenerator.sendJson")(function* <S extends Schema.Top>(
  label: string,
  request: HttpClientRequest.HttpClientRequest,
  schema: S,
) {
  const response = yield* executeRequest(label, request);
  const body = yield* response.json.pipe(Effect.orElseSucceed((): unknown => undefined));
  return yield* decodeReply(label, schema, body);
});

export const withTimeout =
  (label: string, duration: typeof GENERATE_TIMEOUT | typeof LIST_MODELS_TIMEOUT) =>
  <A, R>(effect: Effect.Effect<A, TextGeneratorRequestError, R>) =>
    effect.pipe(
      Effect.timeoutOrElse({
        duration,
        orElse: () =>
          Effect.fail(
            new TextGeneratorRequestError({ detail: `${label} took too long to respond.` }),
          ),
      }),
    );

function completedReason(label: string, reason: string | null | undefined) {
  if (reason === "length" || reason === "max_tokens" || reason === "model_context_window_exceeded")
    return new TextGeneratorRequestError({ detail: `${label} reached its output limit.` });
  if (reason === "content_filter" || reason === "refusal")
    return new TextGeneratorRequestError({ detail: `${label} declined to complete the response.` });
  return undefined;
}

export function completedText(
  label: string,
  text: string | null | undefined,
  reason: string | null | undefined,
) {
  const reasonError = completedReason(label, reason);
  if (reasonError) return Effect.fail(reasonError);
  return text?.trim()
    ? Effect.succeed(text)
    : Effect.fail(new TextGeneratorRequestError({ detail: `${label} returned no text.` }));
}

export interface SseStreamStep {
  readonly text?: string;
  readonly done?: boolean;
}

export interface SseStreamReader {
  readonly readEvent: (event: Sse.Event) => Effect.Effect<SseStreamStep, TextGeneratorRequestError>;
  readonly finishReason: () => string | null | undefined;
}

export const parseEventJson = (label: string, data: string) =>
  decodeJsonUnknown(data).pipe(
    Effect.mapError(
      (cause) =>
        new TextGeneratorRequestError({
          detail: `${label} returned a reply AgentVela couldn't read.`,
          cause,
        }),
    ),
  );

export const readInlineSseError = (label: string, event: Sse.Event, parsed: unknown) => {
  const apiError = decodeApiErrorBody(parsed);
  if (apiError._tag === "Some") {
    const detail = truncateDetail(apiError.value.error.message);
    return new TextGeneratorRequestError({
      detail: `${label} returned an error${detail ? `: ${detail}` : "."}`,
    });
  }
  const hasErrorType =
    typeof parsed === "object" && parsed !== null && "type" in parsed && parsed.type === "error";
  if (event.event === "error" || hasErrorType) {
    return new TextGeneratorRequestError({ detail: `${label} returned an error.` });
  }
  return undefined;
};

const verifyStreamComplete = (
  label: string,
  reader: SseStreamReader,
  state: () => { readonly done: boolean; readonly hasNonWhitespace: boolean },
) =>
  Effect.suspend(() => {
    const reason = reader.finishReason();
    const reasonError = completedReason(label, reason);
    if (reasonError) return Effect.fail(reasonError);
    const { done, hasNonWhitespace } = state();
    if (!done && !reason) {
      return Effect.fail(
        new TextGeneratorRequestError({ detail: `${label} ended the response early.` }),
      );
    }
    if (!hasNonWhitespace) {
      return Effect.fail(new TextGeneratorRequestError({ detail: `${label} returned no text.` }));
    }
    return Effect.void;
  });

const createSseChunkProcessor = (label: string, reader: SseStreamReader) => {
  let done = false;
  let hasNonWhitespace = false;
  let pendingEvents: Array<Sse.Event> = [];
  const parser = Sse.makeParser(
    (event) => {
      if (event._tag === "Event") pendingEvents.push(event);
    },
    { maxEventSize: MAX_SSE_EVENT_SIZE },
  );
  const processChunk = Effect.fnUntraced(function* (chunk: string) {
    const error = parser.feed(chunk);
    if (error !== undefined) {
      return yield* new TextGeneratorRequestError({
        detail: `${label} returned a reply AgentVela couldn't read.`,
        cause: error,
      });
    }
    const events = pendingEvents;
    pendingEvents = [];
    let text = "";
    for (const event of events) {
      const step = yield* reader.readEvent(event);
      if (step.text) {
        text += step.text;
        if (!hasNonWhitespace && step.text.trim().length > 0) hasNonWhitespace = true;
      }
      if (step.done) {
        done = true;
        break;
      }
    }
    return { text, done };
  });
  return {
    processChunk,
    verify: verifyStreamComplete(label, reader, () => ({ done, hasNonWhitespace })),
  };
};

const streamSseEvents = <E>(
  label: string,
  bytes: Stream.Stream<Uint8Array, E>,
  reader: SseStreamReader,
): Stream.Stream<string, TextGeneratorRequestError> =>
  Stream.suspend(() => {
    const { processChunk, verify } = createSseChunkProcessor(label, reader);
    return bytes.pipe(
      Stream.mapError(
        (cause) =>
          new TextGeneratorRequestError({
            detail: `Couldn't reach ${label}. Check the base URL and your connection.`,
            cause,
          }),
      ),
      Stream.decodeText(),
      Stream.concat(Stream.succeed("\n\n")),
      Stream.mapEffect(processChunk),
      Stream.takeUntil((batch) => batch.done),
      Stream.filter((batch) => batch.text.length > 0),
      Stream.map((batch) => batch.text),
      Stream.concat(Stream.fromEffect(verify).pipe(Stream.drain)),
    );
  });

export const streamCompletion = <
  S extends Schema.Top & { readonly DecodingServices: never },
>(options: {
  readonly label: string;
  readonly request: HttpClientRequest.HttpClientRequest;
  readonly fallbackSchema: S;
  readonly readFallback: (value: S["Type"]) => Effect.Effect<string, TextGeneratorRequestError>;
  readonly createReader: () => SseStreamReader;
}) =>
  Stream.unwrap(
    Effect.gen(function* () {
      const response = yield* executeRequest(options.label, options.request).pipe(
        withTimeout(options.label, GENERATE_TIMEOUT),
      );
      if ((response.headers["content-type"] ?? "").toLowerCase().includes("application/json")) {
        const body = yield* response.json.pipe(Effect.orElseSucceed((): unknown => undefined));
        const decoded = yield* decodeReply(options.label, options.fallbackSchema, body);
        return Stream.fromEffect(options.readFallback(decoded));
      }
      return streamSseEvents(options.label, response.stream, options.createReader());
    }),
  ).pipe(
    Stream.timeoutOrElse({
      duration: GENERATE_TIMEOUT,
      orElse: () =>
        Stream.fail(
          new TextGeneratorRequestError({ detail: `${options.label} took too long to respond.` }),
        ),
    }),
  );
