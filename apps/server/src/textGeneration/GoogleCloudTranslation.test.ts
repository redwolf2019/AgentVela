import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import { expect, vi } from "vite-plus/test";
import { translateGoogleCloud } from "./GoogleCloudTranslation.ts";

const translate = (text: string, upstream: typeof fetch, targetLanguage = "ja") =>
  translateGoogleCloud(
    { text, targetLanguage, destination: "google-cloud-translation-v2" },
    "test-api-key",
  ).pipe(
    Effect.provide(FetchHttpClient.layer),
    Effect.provideService(FetchHttpClient.Fetch, upstream),
  );

it.effect(
  "respects both Google request limits without splitting Unicode pairs or dropping Markdown",
  () =>
    Effect.gen(function* () {
      const source =
        "字".repeat(15_999) + "🌍" + "字".repeat(24_000) + "\n\n" + "- item\n".repeat(130);
      const upstream = vi.fn<typeof fetch>(async (_url, init) => {
        const raw = String(init?.body);
        const { q } = JSON.parse(raw) as { q: string[] };
        expect(Buffer.byteLength(raw)).toBeLessThanOrEqual(100_000);
        expect(q.length).toBeLessThanOrEqual(128);
        expect(q.every((text) => text.isWellFormed())).toBe(true);
        return Response.json({
          data: { translations: q.map((translatedText) => ({ translatedText })) },
        });
      });
      expect(yield* translate(source, upstream)).toBe(source);
      expect(upstream.mock.calls.length).toBeGreaterThan(1);
    }),
);

it.effect("leaves a fenced reply local and rejects invalid languages or incomplete replies", () =>
  Effect.gen(function* () {
    const upstream = vi.fn<typeof fetch>(async () => Response.json({ data: { translations: [] } }));
    const code = "```js\nconst x = 1;\n```";
    expect(yield* translate(code, upstream)).toBe(code);
    expect((yield* Effect.flip(translate("Hello", upstream, "not a language"))).detail).toContain(
      "language code",
    );
    expect(upstream).not.toHaveBeenCalled();
    expect((yield* Effect.flip(translate("Hello", upstream))).detail).toContain("incomplete");
    upstream.mockResolvedValueOnce(
      Response.json({
        data: { translations: [{ translatedText: "Bonjour" }, { translatedText: "   " }] },
      }),
    );
    expect((yield* Effect.flip(translate("Hello *world*", upstream))).detail).toContain(
      "incomplete",
    );
  }),
);

it.effect("keeps link syntax and formulas intact after a byte-order mark", () =>
  Effect.gen(function* () {
    const upstream = vi.fn<typeof fetch>(async () =>
      Response.json({
        data: {
          translations: ["Voir", "documentation", "pour", "."].map((translatedText) => ({
            translatedText,
          })),
        },
      }),
    );
    const source = "\uFEFFRead [docs](https://example.test) for $distance / time$.";
    const result = yield* translate(source, upstream, "fr");
    expect(JSON.parse(String(upstream.mock.calls[0]?.[1]?.body)).q).toEqual([
      "Read",
      "docs",
      "for",
      ".",
    ]);
    expect(result).toBe("\uFEFFVoir [documentation](https://example.test) pour $distance / time$.");
  }),
);

it.effect("releases a rejected response without waiting for its body to end", () =>
  Effect.gen(function* () {
    const upstream = vi.fn<typeof fetch>(
      async () => new Response(new ReadableStream(), { status: 429 }),
    );
    const error = yield* Effect.flip(translate("hello", upstream));
    expect(error.detail).toContain("429");
    expect(upstream.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  }),
);
