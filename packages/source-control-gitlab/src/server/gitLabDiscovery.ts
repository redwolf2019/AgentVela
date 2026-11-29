import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { SourceControlProviderKind } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { parseGitRemoteHost } from "@t3tools/source-control-core/shared/definition";
import {
  probeSourceControlProvider,
  providerAuth,
  refineUnknownRemoteProvider,
  type SourceControlCliDiscoverySpec,
  type SourceControlManagedCliDiscoverySpec,
} from "@t3tools/source-control-core/server/discovery";
import * as SourceControlHost from "@t3tools/source-control-core/server/SourceControlHost";

import { gitLabAuthorityOf, gitLabOriginForHost } from "../shared/definition.ts";
import * as GitLabCli from "./GitLabCli.ts";
import * as GitLabCredentials from "./GitLabCredentials.ts";
import * as GitLabHttpApi from "./GitLabHttpApi.ts";

const decodeUser = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ username: Schema.String })),
);

class GitLabDiscoveryUnsettledError extends Schema.TaggedError<GitLabDiscoveryUnsettledError>()(
  "GitLabDiscoveryUnsettledError",
  {},
) {}

function providerLabelForHost(host: string): string {
  return gitLabAuthorityOf(host) === "gitlab.com" ? "GitLab" : "GitLab Self-Hosted";
}

function candidateHostForRemote(
  context: Parameters<SourceControlManagedCliDiscoverySpec["refineUnknownRemote"]>[0]["context"],
): string | null {
  const remoteHost = parseGitRemoteHost(context.remoteUrl)?.host;
  const baseUrl = URL.parse(context.provider.baseUrl);
  if (baseUrl?.protocol === "http:" && baseUrl.host) {
    return baseUrl.origin;
  }
  return remoteHost ?? (baseUrl?.host || null);
}

export const makeGitLabDiscovery = Effect.fn("GitLabSourceControlProvider.makeDiscovery")(
  function* (cliDiscovery: SourceControlCliDiscoverySpec) {
    const credentials = yield* GitLabCredentials.GitLabCredentials;
    const httpApi = yield* GitLabHttpApi.GitLabHttpApi;
    const sourceControlHost = yield* SourceControlHost.SourceControlHost;
    const environment = yield* HostProcess.Environment;

    return {
      type: "managed-cli",
      kind: cliDiscovery.kind,
      label: cliDiscovery.label,
      installHint: cliDiscovery.installHint,
      probe: Effect.fn("GitLabSourceControlProvider.discovery")(function* (cwd: string) {
        const cli = yield* probeSourceControlProvider({
          cwd,
          process: sourceControlHost.process,
          spec: cliDiscovery,
        });
        const configured = yield* credentials.listConfiguredHosts;
        const enabled = configured.filter((host) => host.enabled);
        const defaultHost = GitLabCli.defaultHost(environment);
        const targetHost =
          enabled.find((host) => host.authority === "gitlab.com")?.hostKey ??
          enabled[0]?.hostKey ??
          (credentials.hasEnvironmentToken ? defaultHost : null);

        if (targetHost === null) return cli;

        const resolved = yield* credentials.resolve(targetHost).pipe(Effect.result);
        if (Result.isFailure(resolved)) {
          if (resolved.failure._tag === "GitLabHostDisabledError") return cli;
          return {
            ...cli,
            status: "available" as const,
            auth: providerAuth({
              status: "unauthenticated",
              host: gitLabAuthorityOf(targetHost),
              detail: resolved.failure.message,
            }),
          };
        }
        if (Option.isNone(resolved.success)) return cli;

        const credential = resolved.success.value;
        const viewer = yield* httpApi
          .executeApi({ cwd, credential, args: ["api", "user"] })
          .pipe(Effect.result);
        const username = Result.isSuccess(viewer)
          ? Option.getOrUndefined(decodeUser(viewer.success.stdout))?.username
          : undefined;
        const accounts = cli.auth.accounts === undefined ? {} : { accounts: cli.auth.accounts };
        const tokenSource =
          credential.source === "settings" ? "the token saved in Settings" : "GITLAB_TOKEN";

        return {
          ...cli,
          status: "available" as const,
          auth: {
            ...(username !== undefined
              ? providerAuth({
                  status: "authenticated",
                  account: username,
                  host: credential.authority,
                  detail:
                    credential.source === "settings"
                      ? "Using the token saved in Settings; it overrides GITLAB_TOKEN and the glab login."
                      : "Using GITLAB_TOKEN from the server environment; it overrides the glab login.",
                })
              : Result.isFailure(viewer) && viewer.failure._tag !== "GitLabCliAuthenticationError"
                ? providerAuth({
                    status: "unknown",
                    host: credential.authority,
                    detail: `Could not check ${tokenSource}: ${viewer.failure.message}`,
                  })
                : providerAuth({
                    status: "unauthenticated",
                    host: credential.authority,
                    detail:
                      credential.source === "settings"
                        ? "GitLab refused the token saved in Settings. Replace or remove it in Settings → Source control & issues."
                        : "GitLab refused GITLAB_TOKEN. Replace it, or unset it to use `glab auth login`.",
                  })),
            ...accounts,
          },
        };
      }),
      refineUnknownRemote: Effect.fn("GitLabSourceControlProvider.refineUnknownRemote")(function* ({
        cwd,
        context,
      }) {
        const candidateHost = candidateHostForRemote(context);
        if (candidateHost === null) return null;

        const resolved = yield* credentials.resolve(candidateHost).pipe(Effect.result);
        if (Result.isFailure(resolved)) {
          if (resolved.failure._tag === "GitLabHostDisabledError") {
            return {
              kind: SourceControlProviderKind.make("gitlab"),
              name: providerLabelForHost(candidateHost),
              baseUrl: gitLabOriginForHost(candidateHost),
            };
          }
          return yield* new GitLabDiscoveryUnsettledError();
        }
        if (Option.isSome(resolved.success)) {
          const cred = resolved.success.value;
          return {
            kind: SourceControlProviderKind.make("gitlab"),
            name: providerLabelForHost(cred.authority),
            baseUrl: cred.origin,
          };
        }

        const verdict = yield* refineUnknownRemoteProvider({
          specs: [cliDiscovery],
          process: sourceControlHost.process,
          cwd,
          context,
        }).pipe(Effect.provideService(HostProcess.Environment, environment));

        if (!verdict.settled) {
          return yield* new GitLabDiscoveryUnsettledError();
        }
        return verdict.provider;
      }),
    } satisfies SourceControlManagedCliDiscoverySpec;
  },
);
