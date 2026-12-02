import {
  MAX_TRANSLATION_LENGTH,
  TextGeneratorError,
  type TranslateChatTextInput,
} from "@t3tools/contracts";
import { markdownTranslationRanges } from "@t3tools/shared/markdownTranslation";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";

const endpoint = "https://translation.googleapis.com/language/translate/v2";
const reply = Schema.Struct({
  data: Schema.Struct({
    translations: Schema.Array(Schema.Struct({ translatedText: Schema.NonEmptyString })),
  }),
});
const languageAliases = new Map([
  ["简体中文", "zh-CN"],
  ["简体", "zh-CN"],
  ["中文", "zh-CN"],
  ["simplified chinese", "zh-CN"],
  ["繁體中文", "zh-TW"],
  ["繁体中文", "zh-TW"],
  ["traditional chinese", "zh-TW"],
  ["zh-hans", "zh-CN"],
  ["zh-hant", "zh-TW"],
  ["英文", "en"],
  ["英语", "en"],
]);
for (const code of ["en", "de", "fr", "es", "it", "ja", "ko", "pt", "ru", "sv", "zh-CN", "zh-TW"]) {
  for (const locale of ["en", "zh", code]) {
    const name = new Intl.DisplayNames([locale], { type: "language" }).of(code);
    if (name) languageAliases.set(name.toLowerCase(), code);
  }
}

const failure = (detail: string) => new TextGeneratorError({ detail });

const translateBatch = Effect.fn("GoogleCloudTranslation.request")(function* (
  apiKey: string,
  target: string,
  q: string[],
) {
  const http = HttpClient.withScope(yield* HttpClient.HttpClient);
  const request = HttpClientRequest.post(endpoint).pipe(
    HttpClientRequest.setHeader("X-Goog-Api-Key", apiKey),
    HttpClientRequest.bodyJsonUnsafe({ q, target, format: "text" }),
  );
  const response = yield* http.execute(request).pipe(
    Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
    Effect.provideService(HttpClient.TracerDisabledWhen, () => true),
    Effect.mapError(() => failure("Could not reach Google Cloud Translation.")),
  );
  if (response.status < 200 || response.status >= 300) {
    return yield* failure(
      `Google Cloud Translation returned HTTP ${response.status}. Check the API key, quota, and target language.`,
    );
  }
  const parsed = yield* response.json.pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(reply)),
    Effect.mapError(() => failure("Google Cloud Translation returned an unreadable response.")),
  );
  if (
    parsed.data.translations.length !== q.length ||
    parsed.data.translations.some(({ translatedText }) => !translatedText.trim())
  )
    return yield* failure("Google Cloud Translation returned an incomplete translation.");
  return parsed.data.translations;
}, Effect.scoped);

type Range = ReturnType<typeof markdownTranslationRanges>[number];

function* googleBatches(ranges: Range[]) {
  let batch: Range[] = [];
  let bytes = 0;
  for (const range of ranges) {
    for (let start = 0; start < range.text.length;) {
      let end = Math.min(start + 16_000, range.text.length);
      if (end < range.text.length && /[\uDC00-\uDFFF]/.test(range.text[end]!)) end--;
      const text = range.text.slice(start, end);
      const size = Buffer.byteLength(JSON.stringify(text)) + 1;
      if (batch.length === 128 || bytes + size > 99_000) {
        yield batch;
        batch = [];
        bytes = 0;
      }
      batch.push({ start: range.start + start, end: range.start + end, text });
      bytes += size;
      start = end;
    }
  }
  if (batch.length) yield batch;
}

export const translateGoogleCloud = Effect.fn("GoogleCloudTranslation.translate")(
  function* (input: TranslateChatTextInput, apiKey: string) {
    const language = input.targetLanguage.trim();
    const target = languageAliases.get(language.toLowerCase()) ?? language;
    if (!/^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i.test(target))
      return yield* failure("Enter a Google Cloud target language code such as en or zh-CN.");
    const ranges = yield* Effect.try({
      try: () => markdownTranslationRanges(input.text),
      catch: () =>
        failure("Could not read the Markdown in this passage. Select a shorter passage."),
    });
    const parts: string[] = [];
    let offset = 0;
    let length = input.text.length - ranges.reduce((sum, range) => sum + range.text.length, 0);
    for (const batch of googleBatches(ranges)) {
      const translations = yield* translateBatch(
        apiKey,
        target,
        batch.map((range) => range.text),
      );
      for (const [i, range] of batch.entries()) {
        const text = translations[i]!.translatedText;
        length += text.length;
        if (length > MAX_TRANSLATION_LENGTH)
          return yield* failure("Translation is too long. Select a shorter passage.");
        parts.push(input.text.slice(offset, range.start), text);
        offset = range.end;
      }
    }
    parts.push(input.text.slice(offset));
    return parts.join("");
  },
  Effect.timeoutOrElse({
    duration: "2 minutes",
    orElse: () => Effect.fail(failure("Google Cloud Translation timed out.")),
  }),
);
