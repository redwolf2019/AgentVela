import { it } from "@effect/vitest";
import {
  chatTranslationDestination,
  DEFAULT_SERVER_SETTINGS,
  MAX_TRANSLATION_LENGTH,
  TranslateChatTextInput,
  type ManagedPolicySummary,
  ProviderDriverKind,
  ProviderInstanceId,
  TextGeneratorConfig,
} from "@t3tools/contracts";
import * as SecretResolver from "@t3tools/secret-provider-core/server/SecretResolver";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import { expect, vi } from "vite-plus/test";

import * as ServerSettings from "../serverSettings.ts";
import { SECRET_REDACTED } from "../settingsSecrets.ts";
import { TEXT_GENERATOR_DRIVERS } from "./textGeneratorDrivers.ts";
import * as TextGenerators from "./TextGenerators.ts";

const ID = ProviderInstanceId.make("router");
const decodeTextGeneratorConfig = Schema.decodeUnknownEffect(TextGeneratorConfig);

const layer = (generator: Partial<TextGeneratorConfig>, policy?: ManagedPolicySummary) =>
  Layer.effect(TextGenerators.TextGenerators, TextGenerators.make).pipe(
    Layer.provideMerge(
      ServerSettings.layerTest(
        {
          textGenerators: {
            [ID]: { kind: "openaiCompatible", baseUrl: "https://api.test/v1", ...generator },
          },
        },
        policy,
      ),
    ),
    Layer.provide(FetchHttpClient.layer),
    Layer.provide(Layer.mock(SecretResolver.SecretResolver)({})),
  );

const request = {
  operation: "generateThreadTitle",
  cwd: "/unused",
  prompt: "Name this thread.",
  outputSchema: Schema.Struct({ title: Schema.String }),
  modelSelection: { instanceId: ID, model: "some/model" },
} as const;

it.effect.each([
  {
    kind: "openaiCompatible",
    path: "/v1/chat/completions",
    auth: ["authorization", "Bearer secret"],
    reply: { choices: [{ message: { content: '{"title":"Fix login"}' } }] },
  },
  {
    kind: "anthropic",
    path: "/v1/messages",
    auth: ["x-api-key", "secret"],
    reply: { content: [{ type: "text", text: '{"title":"Fix login"}' }] },
  },
] as const)("$kind generates structured text with its API's request shape", (api) =>
  Effect.gen(function* () {
    const upstream = vi.fn<typeof fetch>(async (url, init) => {
      expect(new URL(String(url)).pathname).toBe(api.path);
      expect(init?.redirect).toBe("error");
      expect(new Headers(init?.headers).get(api.auth[0])).toBe(api.auth[1]);
      const body = JSON.parse(String(init?.body));
      expect(body.model).toBe("some/model");
      expect(body.messages).toEqual([{ role: "user", content: "Name this thread." }]);
      return Response.json(api.reply);
    });
    const generators = yield* TextGenerators.TextGenerators.pipe(
      Effect.provide(layer({ kind: api.kind, apiKey: "secret" })),
    );
    const run = yield* generators.runner(ID);
    expect(run).toBeDefined();
    const result = yield* run!(request).pipe(
      Effect.provideService(FetchHttpClient.Fetch, upstream),
    );
    expect(result).toEqual({ title: "Fix login" });
    expect(yield* generators.runner(ProviderInstanceId.make("codex"))).toBeUndefined();

    upstream.mockResolvedValueOnce(
      Response.json({ error: { message: "Incorrect API key provided" } }, { status: 401 }),
    );
    const failure = yield* Effect.flip(
      run!(request).pipe(Effect.provideService(FetchHttpClient.Fetch, upstream)),
    );
    expect(failure.detail).toMatch(/rejected the API key: Incorrect API key provided$/);
  }),
);

it.effect.each(["openaiCompatible", "anthropic"] as const)(
  "%s preserves Markdown indentation and trailing newlines in translations",
  (kind) =>
    Effect.gen(function* () {
      const text = "    const answer = 42;\n";
      const connection = { baseUrl: "https://api.test", label: "test", apiKey: "" };
      const reply =
        kind === "anthropic"
          ? { content: [{ type: "text", text }] }
          : { choices: [{ message: { content: text } }] };
      const result = yield* TEXT_GENERATOR_DRIVERS[kind]
        .generate(connection, "translator", "source", "Translate to English.")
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
] as const)("$kind rejects partial output after $reason", ({ kind, reason, error }) =>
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

it.effect("a turned-off text generator fails instead of calling its API", () =>
  Effect.gen(function* () {
    const upstream = vi.fn<typeof fetch>();
    const generators = yield* TextGenerators.TextGenerators.pipe(
      Effect.provide(layer({ enabled: false, label: "OpenRouter" })),
    );
    const run = yield* generators.runner(ID);
    const failure = yield* Effect.flip(
      run!(request).pipe(Effect.provideService(FetchHttpClient.Fetch, upstream)),
    );
    expect(failure.detail).toBe("OpenRouter is off. Turn it on in Settings → Providers.");
    expect(upstream).not.toHaveBeenCalled();
  }),
);

it.effect("lists models once per config, following Anthropic pagination, until refreshed", () =>
  Effect.gen(function* () {
    const upstream = vi.fn<typeof fetch>(async (url) => {
      const parsed = new URL(String(url));
      expect(parsed.pathname).toBe("/v1/models");
      return parsed.searchParams.get("after_id") === "claude-b"
        ? Response.json({ data: [{ id: "claude-a" }], has_more: false })
        : Response.json({
            data: [{ id: "claude-b", display_name: "Claude B" }],
            has_more: true,
            last_id: "claude-b",
          });
    });
    const program = Effect.gen(function* () {
      const generators = yield* TextGenerators.TextGenerators;
      const settings = yield* ServerSettings.ServerSettingsService;
      const list = (refresh?: boolean) =>
        generators
          .listModels({ id: ID, ...(refresh ? { refresh } : {}) })
          .pipe(Effect.provideService(FetchHttpClient.Fetch, upstream));

      expect((yield* list()).models).toEqual([
        { id: "claude-a", name: "claude-a" },
        { id: "claude-b", name: "Claude B" },
      ]);
      yield* list();
      expect(upstream).toHaveBeenCalledTimes(2);

      yield* list(true);
      expect(upstream).toHaveBeenCalledTimes(4);

      yield* settings.updateSettings({
        textGenerators: {
          [ID]: {
            kind: "anthropic",
            baseUrl: "https://api.test/v1",
            apiKey: "rotated",
            enabled: true,
          },
        },
      });
      yield* list();
      expect(upstream).toHaveBeenCalledTimes(6);
    });
    yield* program.pipe(Effect.provide(layer({ kind: "anthropic", apiKey: "secret" })));
  }),
);

it.effect("checks unsaved settings, keeping the saved key behind a redaction marker", () =>
  Effect.gen(function* () {
    const seen: Array<{ url: string; auth: string | null }> = [];
    const upstream = vi.fn<typeof fetch>(async (url, init) => {
      seen.push({ url: String(url), auth: new Headers(init?.headers).get("authorization") });
      return String(url).endsWith("/chat/completions")
        ? Response.json({
            model: JSON.parse(String(init?.body)).model,
            choices: [{ finish_reason: "stop", message: { content: "OK" } }],
          })
        : Response.json({ data: [{ id: "model-a" }] });
    });
    const generators = yield* TextGenerators.TextGenerators.pipe(
      Effect.provide(layer({ apiKey: "saved-key" })),
    );
    const list = (id: string, config: Partial<TextGeneratorConfig>) =>
      generators
        .listModels({
          id: ProviderInstanceId.make(id),
          config: {
            kind: "openaiCompatible",
            baseUrl: "https://new.test/v1",
            apiKey: "",
            enabled: true,
            ...config,
          },
        })
        .pipe(Effect.provideService(FetchHttpClient.Fetch, upstream));

    expect((yield* list("draft", { apiKey: "typed-key" })).models).toEqual([
      { id: "model-a", name: "model-a" },
    ]);
    yield* list(ID, { apiKey: SECRET_REDACTED, baseUrl: "https://api.test/v1" });
    // The saved key goes only to the endpoint it was saved for.
    yield* list(ID, { apiKey: SECRET_REDACTED });
    expect(seen).toEqual([
      { url: "https://new.test/v1/models", auth: "Bearer typed-key" },
      { url: "https://api.test/v1/models", auth: "Bearer saved-key" },
      { url: "https://new.test/v1/models", auth: null },
    ]);

    // Listing alone proves nothing about the key on some APIs; a test asks the model itself.
    const tested = yield* generators
      .listModels({ id: ID, test: true, model: "chosen/model" })
      .pipe(Effect.provideService(FetchHttpClient.Fetch, upstream));
    expect(tested.testedModel).toBe("chosen/model");
    expect(seen.at(-1)).toEqual({
      url: "https://api.test/v1/chat/completions",
      auth: "Bearer saved-key",
    });

    // An allow-list names agent drivers only, so no unsaved config may reach an API either.
    const managed = yield* TextGenerators.TextGenerators.pipe(
      Effect.provide(
        layer(
          { apiKey: "saved-key" },
          {
            organization: "Example Corp",
            lockedSettings: [],
            limits: {
              providers: {
                allowedDrivers: [ProviderDriverKind.make("codex")],
                lockedInstanceFields: {},
              },
            },
          },
        ),
      ),
    );
    const requestsBefore = seen.length;
    const refused = yield* managed
      .listModels({
        id: ProviderInstanceId.make("draft"),
        config: {
          kind: "openaiCompatible",
          baseUrl: "https://new.test/v1",
          apiKey: "k",
          enabled: true,
        },
        test: true,
      })
      .pipe(Effect.provideService(FetchHttpClient.Fetch, upstream), Effect.flip);
    expect(refused.detail).toContain("policy");
    expect(seen).toHaveLength(requestsBefore);
  }),
);

it.effect.each([
  {
    kind: "openaiCompatible",
    generatePath: "/v1/chat/completions",
    modelsSearch: "",
    reply: { choices: [{ message: { content: "OK" } }] },
  },
  {
    kind: "anthropic",
    generatePath: "/v1/messages",
    modelsSearch: "?limit=1000",
    reply: { content: [{ type: "text", text: "OK" }] },
  },
] as const)(
  "$kind keeps endpoints in the pathname when baseUrl ends with empty query or fragment",
  (api) =>
    Effect.gen(function* () {
      const generators = yield* TextGenerators.TextGenerators.pipe(Effect.provide(layer({})));
      for (const baseUrl of [
        "https://api.test/v1?",
        "https://api.test/v1#",
        "https://api.test/v1/?#",
      ]) {
        const seen: Array<{ pathname: string; search: string; hash: string }> = [];
        const upstream = vi.fn<typeof fetch>(async (url, init) => {
          const parsed = new URL(String(url));
          seen.push({ pathname: parsed.pathname, search: parsed.search, hash: parsed.hash });
          return (init?.method ?? "GET") === "GET"
            ? Response.json({ data: [{ id: "some/model" }] })
            : Response.json(api.reply);
        });
        const config = yield* decodeTextGeneratorConfig({
          kind: api.kind,
          baseUrl,
          apiKey: "secret",
          enabled: true,
        });
        yield* generators
          .listModels({ id: ID, config, test: true, model: "some/model" })
          .pipe(Effect.provideService(FetchHttpClient.Fetch, upstream));
        expect(seen).toEqual([
          { pathname: "/v1/models", search: api.modelsSearch, hash: "" },
          { pathname: api.generatePath, search: "", hash: "" },
        ]);
      }
    }),
);

it.effect("sends only the selected text to the configured translation destination", () =>
  Effect.gen(function* () {
    const generators = yield* TextGenerators.TextGenerators;
    const settings = yield* ServerSettings.ServerSettingsService;
    const selection = { instanceId: ID, model: "translator" };
    const input = {
      text: "  Keep `config.ts`.",
      targetLanguage: "简体中文",
      destination: chatTranslationDestination(
        { ...DEFAULT_SERVER_SETTINGS.chatTranslation, selection },
        (yield* settings.getSettings).textGenerators[ID],
      )!,
    };
    const upstream = vi.fn<typeof fetch>(async (_url, init) => {
      expect(JSON.parse(String(init?.body))).toEqual({
        model: "translator",
        messages: [
          { role: "system", content: "Translate to 简体中文." },
          { role: "user", content: input.text },
        ],
      });
      return Response.json({ choices: [{ message: { content: "保留 `config.ts`。" } }] });
    });
    const translate = (destination = input.destination) =>
      generators
        .translate({ ...input, destination })
        .pipe(Effect.provideService(FetchHttpClient.Fetch, upstream));
    expect((yield* Effect.flip(translate())).detail).toContain("Choose an enabled");
    yield* settings.updateSettings({
      chatTranslation: { selection, prompt: "Translate to {targetLanguage}." },
    });
    expect((yield* Effect.flip(translate("previous endpoint"))).detail).toContain("model changed");
    expect(upstream).not.toHaveBeenCalled();
    expect(yield* translate()).toBe("保留 `config.ts`。");
    upstream.mockResolvedValueOnce(
      Response.json({ error: { message: input.text } }, { status: 500 }),
    );
    expect((yield* Effect.flip(translate())).detail).not.toContain(input.text);
    yield* settings.updateSettings({ textGenerators: { [ID]: null } });
    expect((yield* settings.getSettings).chatTranslation.selection).toBeNull();
    expect((yield* Effect.flip(translate())).detail).toContain("Choose an enabled");
    expect(upstream).toHaveBeenCalledTimes(2);
  }).pipe(Effect.provide(layer({}))),
);

it("bounds translation inputs before a provider is called", () => {
  const valid = {
    text: "hello",
    targetLanguage: DEFAULT_SERVER_SETTINGS.chatTranslation.targetLanguage,
    destination: "configured",
  };
  const accepts = Schema.is(TranslateChatTextInput);
  expect(accepts(valid)).toBe(true);
  expect(accepts({ ...valid, text: "  " })).toBe(false);
  expect(accepts({ ...valid, text: "a".repeat(MAX_TRANSLATION_LENGTH + 1) })).toBe(false);
  expect(accepts({ ...valid, targetLanguage: "" })).toBe(false);
});

it.effect(
  "switches Google translation on explicitly, preserves Markdown and rejects stale destinations",
  () =>
    Effect.gen(function* () {
      const generators = yield* TextGenerators.TextGenerators;
      const settings = yield* ServerSettings.ServerSettingsService;
      const input = {
        text: "# Hello\n\nSee [docs](https://private.test) and `name`.\n\n```js\nrun()\n```",
        targetLanguage: "简体中文",
        destination: "google-cloud-translation-v2",
      };
      const upstream = vi.fn<typeof fetch>(async (url, init) => {
        expect(String(url)).toBe("https://translation.googleapis.com/language/translate/v2");
        expect(init?.method).toBe("POST");
        expect(init?.redirect).toBe("error");
        expect(new Headers(init?.headers).get("x-goog-api-key")).toBe("google-test");
        const body = JSON.parse(String(init?.body));
        expect(body).toEqual({
          q: ["Hello", "See", "docs", "and", "."],
          target: "zh-CN",
          format: "text",
        });
        return Response.json({
          data: {
            translations: ["你好", "见", "文档", "和", "。"].map((translatedText) => ({
              translatedText,
            })),
          },
        });
      });
      const translate = (destination = input.destination) =>
        generators
          .translate({ ...input, destination })
          .pipe(Effect.provideService(FetchHttpClient.Fetch, upstream));
      yield* settings.updateSettings({ chatTranslation: { useGoogleCloud: true } });
      expect((yield* Effect.flip(translate())).detail).toContain("API key");
      yield* settings.updateSettings({ chatTranslation: { googleApiKey: "google-test" } });
      expect((yield* Effect.flip(translate("old-model"))).detail).toContain("model changed");
      expect(upstream).not.toHaveBeenCalled();
      expect(yield* translate()).toBe(
        "# 你好\n\n见 [文档](https://private.test) 和 `name`。\n\n```js\nrun()\n```",
      );
      upstream.mockResolvedValueOnce(
        Response.json({ error: { message: "google-test" } }, { status: 403 }),
      );
      const failure = yield* Effect.flip(translate());
      expect(failure.detail).toContain("403");
      expect(failure.detail).not.toContain("google-test");
      expect(yield* translate()).toContain("你好");
      yield* settings.updateSettings({ chatTranslation: { useGoogleCloud: false } });
      expect((yield* Effect.flip(translate())).detail).toContain("Choose an enabled");
      expect(upstream).toHaveBeenCalledTimes(3);
    }).pipe(Effect.provide(layer({}))),
);
