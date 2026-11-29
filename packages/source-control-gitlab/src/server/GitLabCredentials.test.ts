import { afterEach, beforeEach, describe, expect, it, vi } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";

import { DEFAULT_SERVER_SETTINGS, SecretProviderId, SecretProviderKind } from "@t3tools/contracts";
import { applyServerSettingsPatch } from "@t3tools/shared/serverSettings";
import * as TestSourceControlHost from "@t3tools/source-control-testing/TestSourceControlHost";
import * as GitLabCredentials from "./GitLabCredentials.ts";

const ENV_VARS = ["GITLAB_HOST", "GITLAB_TOKEN", "GITLAB_ACCESS_TOKEN", "OAUTH_TOKEN"] as const;

describe("GitLabCredentials", () => {
  beforeEach(() => {
    for (const name of ENV_VARS) vi.stubEnv(name, "");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.effect("prefers saved tokens and preserves http:// origin for configured hosts", () =>
    Effect.gen(function* () {
      vi.stubEnv("GITLAB_TOKEN", "env-token");
      const creds = yield* GitLabCredentials.GitLabCredentials;

      const dotCom = yield* creds.resolve("gitlab.com");
      expect(Option.isSome(dotCom)).toBe(true);
      if (Option.isSome(dotCom)) {
        expect(Redacted.value(dotCom.value.token)).toBe("saved-dotcom");
        expect(dotCom.value.origin).toBe("https://gitlab.com");
        expect(dotCom.value.source).toBe("settings");
      }

      const internal = yield* creds.resolve("git.internal:8080");
      expect(Option.isSome(internal)).toBe(true);
      if (Option.isSome(internal)) {
        expect(Redacted.value(internal.value.token)).toBe("saved-internal");
        expect(internal.value.origin).toBe("http://git.internal:8080");
        expect(internal.value.authority).toBe("git.internal:8080");
      }

      const listed = yield* creds.listConfiguredHosts;
      expect(listed).toEqual([
        {
          hostKey: "gitlab.com",
          authority: "gitlab.com",
          origin: "https://gitlab.com",
          enabled: true,
        },
        {
          hostKey: "http://git.internal:8080",
          authority: "git.internal:8080",
          origin: "http://git.internal:8080",
          enabled: true,
        },
      ]);
    }).pipe(
      Effect.provide(
        GitLabCredentials.layer.pipe(
          Layer.provide(
            TestSourceControlHost.layer({
              settings: applyServerSettingsPatch(DEFAULT_SERVER_SETTINGS, {
                sourceControlHosts: {
                  gitlab: {
                    tokens: {
                      "gitlab.com": "saved-dotcom",
                      "http://git.internal:8080": "saved-internal",
                    },
                  },
                },
              }),
            }),
          ),
        ),
      ),
    ),
  );

  it.effect("restricts env token fallback to GITLAB_HOST (default gitlab.com)", () =>
    Effect.gen(function* () {
      vi.stubEnv("GITLAB_TOKEN", "env-only-token");
      const creds = yield* GitLabCredentials.GitLabCredentials;

      const dotCom = yield* creds.resolve("gitlab.com");
      expect(Option.isSome(dotCom)).toBe(true);
      if (Option.isSome(dotCom)) {
        expect(Redacted.value(dotCom.value.token)).toBe("env-only-token");
        expect(dotCom.value.source).toBe("env");
      }

      const other = yield* creds.resolve("git.company.com");
      expect(Option.isNone(other)).toBe(true);
    }).pipe(
      Effect.provide(GitLabCredentials.layer.pipe(Layer.provide(TestSourceControlHost.layer()))),
    ),
  );

  it.effect("rejects disabled hosts and malformed hosts safely", () =>
    Effect.gen(function* () {
      const creds = yield* GitLabCredentials.GitLabCredentials;

      const disabled = yield* Effect.flip(creds.resolve("gitlab.com"));
      expect(disabled._tag).toBe("GitLabHostDisabledError");

      const invalid = yield* creds.resolve("https://user:pass@gitlab.com/path");
      expect(Option.isNone(invalid)).toBe(true);
    }).pipe(
      Effect.provide(
        GitLabCredentials.layer.pipe(
          Layer.provide(
            TestSourceControlHost.layer({
              settings: applyServerSettingsPatch(DEFAULT_SERVER_SETTINGS, {
                sourceControlHosts: {
                  gitlab: {
                    hosts: { "gitlab.com": { enabled: false } },
                    tokens: { "gitlab.com": "saved-token" },
                  },
                },
              }),
            }),
          ),
        ),
      ),
    ),
  );

  it.effect("fails instead of falling back when a secret reference could not be resolved", () =>
    Effect.gen(function* () {
      const creds = yield* GitLabCredentials.GitLabCredentials;
      const error = yield* Effect.flip(creds.resolve("gitlab.com"));
      expect(error._tag).toBe("SettingsSecretUnresolvedError");
    }).pipe(
      Effect.provide(
        GitLabCredentials.layer.pipe(
          Layer.provide(
            TestSourceControlHost.layer({
              settings: applyServerSettingsPatch(DEFAULT_SERVER_SETTINGS, {
                secretProviders: {
                  [SecretProviderId.make("vault")]: {
                    kind: SecretProviderKind.make("one_password"),
                    label: "Work vault",
                    config: {},
                  },
                },
                sourceControlHosts: {
                  gitlab: {
                    tokens: {
                      "gitlab.com": {
                        provider: SecretProviderId.make("vault"),
                        reference: "gl#token",
                      },
                    },
                  },
                },
              }),
            }),
          ),
        ),
      ),
    ),
  );
});
