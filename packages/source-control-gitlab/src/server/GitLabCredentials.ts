import {
  requireSettingsSecretLiteral,
  type ServerSettings,
  type SettingsSecretUnresolvedError,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { readSourceControlHostSettings } from "@t3tools/source-control-core/shared/definition";
import * as SourceControlHost from "@t3tools/source-control-core/server/SourceControlHost";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import {
  definition,
  gitLabAuthorityOf,
  gitLabOriginForHost,
  isValidGitLabHost,
  normalizeGitLabHostKey,
  settings as gitLabSettingsSchema,
} from "../shared/definition.ts";

const ENVIRONMENT_TOKEN_VARIABLES = ["GITLAB_TOKEN", "GITLAB_ACCESS_TOKEN", "OAUTH_TOKEN"] as const;

export class GitLabHostDisabledError extends Schema.TaggedError<GitLabHostDisabledError>()(
  "GitLabHostDisabledError",
  { host: Schema.String },
) {
  override get message(): string {
    return `GitLab host ${this.host} is turned off in Settings → Source control & issues.`;
  }
}

export interface GitLabCredential {
  readonly host: string;
  readonly authority: string;
  readonly origin: string;
  readonly token: Redacted.Redacted<string>;
  readonly source: "settings" | "env";
  readonly envVarName?: string;
}

export interface ConfiguredGitLabHost {
  readonly hostKey: string;
  readonly authority: string;
  readonly origin: string;
  readonly enabled: boolean;
}

export type GitLabCredentialResolutionError =
  | GitLabHostDisabledError
  | SettingsSecretUnresolvedError;

export class GitLabCredentials extends Context.Service<
  GitLabCredentials,
  {
    readonly resolve: (
      rawHost: string,
    ) => Effect.Effect<Option.Option<GitLabCredential>, GitLabCredentialResolutionError>;
    readonly listConfiguredHosts: Effect.Effect<ReadonlyArray<ConfiguredGitLabHost>>;
    readonly defaultHost: string;
    readonly defaultOrigin: string;
    readonly hasEnvironmentToken: boolean;
  }
>()("@t3tools/source-control-gitlab/server/GitLabCredentials") {}

function environmentGitLabToken(
  authority: string,
  env: Readonly<Record<string, string | undefined>>,
): { readonly token: string; readonly variable: string } | null {
  const configuredDefault = defaultGitLabAuthority(env);
  if (authority !== configuredDefault) return null;
  for (const name of ENVIRONMENT_TOKEN_VARIABLES) {
    const value = env[name]?.trim();
    if (value) return { token: value, variable: name };
  }
  return null;
}

function defaultGitLabAuthority(env: Readonly<Record<string, string | undefined>>): string {
  const raw = env.GITLAB_HOST?.trim() || "gitlab.com";
  return gitLabAuthorityOf(raw) || "gitlab.com";
}

function defaultGitLabOrigin(env: Readonly<Record<string, string | undefined>>): string {
  const raw = env.GITLAB_HOST?.trim() || "gitlab.com";
  return gitLabOriginForHost(raw);
}

function readSettings(serverSettings: ServerSettings) {
  return readSourceControlHostSettings(
    gitLabSettingsSchema,
    serverSettings.sourceControlHosts[definition.kind],
  );
}

function hostnameWithoutPort(authority: string): string {
  if (authority.startsWith("[")) {
    const endBracket = authority.indexOf("]");
    return endBracket === -1 ? authority : authority.slice(0, endBracket + 1);
  }
  return authority.replace(/:\d+$/u, "");
}

function matchingHostKeys<T>(
  record: Readonly<Record<string, T>>,
  rawHost: string,
  authority: string,
): ReadonlyArray<readonly [key: string, value: T]> {
  const normalized = normalizeGitLabHostKey(rawHost);
  const candidates: Array<readonly [string, T]> = [];
  for (const [key, value] of Object.entries(record)) {
    if (!isValidGitLabHost(key)) continue;
    if (gitLabAuthorityOf(key) === authority) {
      candidates.push([key, value]);
    }
  }
  // SSH remotes carry no HTTP port, so fall back to a unique saved host on the same hostname.
  if (candidates.length === 0 && hostnameWithoutPort(authority) === authority) {
    const byHostname: Array<readonly [string, T]> = [];
    for (const [key, value] of Object.entries(record)) {
      if (!isValidGitLabHost(key)) continue;
      if (hostnameWithoutPort(gitLabAuthorityOf(key)) === authority) {
        byHostname.push([key, value]);
      }
    }
    const distinctAuthorities = new Set(byHostname.map(([key]) => gitLabAuthorityOf(key)));
    if (distinctAuthorities.size === 1) {
      candidates.push(...byHostname);
    }
  }
  candidates.sort(([left], [right]) => {
    const leftNorm = normalizeGitLabHostKey(left);
    const rightNorm = normalizeGitLabHostKey(right);
    if (leftNorm === normalized && rightNorm !== normalized) return -1;
    if (rightNorm === normalized && leftNorm !== normalized) return 1;
    return leftNorm.localeCompare(rightNorm);
  });
  return candidates;
}

function hasConfiguredToken(value: unknown): boolean {
  if (typeof value === "string") return value.trim().length > 0;
  return value !== undefined && value !== null;
}

/** @public */
export const make = Effect.gen(function* () {
  const sourceControlHost = yield* SourceControlHost.SourceControlHost;
  const environment = yield* HostProcess.Environment;
  const defaultAuthority = defaultGitLabAuthority(environment);
  const defaultOrigin = defaultGitLabOrigin(environment);
  const hasEnvToken = ENVIRONMENT_TOKEN_VARIABLES.some((name) =>
    Boolean(environment[name]?.trim()),
  );

  const resolve: GitLabCredentials["Service"]["resolve"] = Effect.fn("GitLabCredentials.resolve")(
    function* (rawHost: string) {
      if (!isValidGitLabHost(rawHost)) return Option.none();
      const authority = gitLabAuthorityOf(rawHost);
      if (!authority) return Option.none();

      const plainSettings = yield* sourceControlHost.settings.get.pipe(
        Effect.orElseSucceed(() => undefined),
      );
      if (plainSettings !== undefined) {
        const parsed = readSettings(plainSettings);
        const choices = matchingHostKeys(parsed.hosts, rawHost, authority);
        if (choices.some(([, choice]) => choice.enabled === false)) {
          return yield* new GitLabHostDisabledError({ host: authority });
        }
      }

      const withSecrets = yield* sourceControlHost.settings
        .getWithSecrets(definition.kind)
        .pipe(Effect.orElseSucceed(() => undefined));
      if (withSecrets !== undefined) {
        const parsed = readSettings(withSecrets);
        const entries = matchingHostKeys(parsed.tokens, rawHost, authority);
        for (const [key, rawToken] of entries) {
          if (!hasConfiguredToken(rawToken)) continue;
          const literal = yield* requireSettingsSecretLiteral(
            rawToken,
            withSecrets.secretProviders,
          );
          const trimmed = literal.trim();
          if (trimmed.length === 0) continue;
          const resolvedAuthority = gitLabAuthorityOf(key) || authority;
          const origin = normalizeGitLabHostKey(key).startsWith("http://")
            ? `http://${resolvedAuthority}`
            : gitLabOriginForHost(key);
          return Option.some({
            host: resolvedAuthority,
            authority: resolvedAuthority,
            origin,
            token: Redacted.make(trimmed),
            source: "settings",
          });
        }
      }

      const fromEnv = environmentGitLabToken(authority, environment);
      if (fromEnv !== null) {
        return Option.some({
          host: authority,
          authority,
          origin: defaultOrigin,
          token: Redacted.make(fromEnv.token),
          source: "env",
          envVarName: fromEnv.variable,
        });
      }

      return Option.none();
    },
  );

  const listConfiguredHosts: GitLabCredentials["Service"]["listConfiguredHosts"] =
    sourceControlHost.settings.get.pipe(
      Effect.map((serverSettings): ReadonlyArray<ConfiguredGitLabHost> => {
        const parsed = readSettings(serverSettings);
        const byAuthority = new Map<string, ConfiguredGitLabHost>();
        for (const [key, tokenValue] of Object.entries(parsed.tokens)) {
          if (!isValidGitLabHost(key) || !hasConfiguredToken(tokenValue)) continue;
          const hostKey = normalizeGitLabHostKey(key);
          const authority = gitLabAuthorityOf(hostKey);
          if (!authority || byAuthority.has(authority)) continue;
          const choices = matchingHostKeys(parsed.hosts, key, authority);
          const enabled = !choices.some(([, choice]) => choice.enabled === false);
          byAuthority.set(authority, {
            hostKey,
            authority,
            origin: gitLabOriginForHost(hostKey),
            enabled,
          });
        }
        return [...byAuthority.values()];
      }),
      Effect.orElseSucceed(() => [] as ReadonlyArray<ConfiguredGitLabHost>),
    );

  return GitLabCredentials.of({
    resolve,
    listConfiguredHosts,
    defaultHost: defaultAuthority,
    defaultOrigin,
    hasEnvironmentToken: hasEnvToken,
  });
});

export const layer = Layer.effect(GitLabCredentials, make);
