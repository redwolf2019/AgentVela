import { type OrchestrationV2ProviderCapabilities } from "@t3tools/contracts";
import { type SelfInvocation } from "@t3tools/shared/nodeRuntime";
import * as EffectAcpErrors from "effect-acp/errors";
import type * as EffectAcpSchema from "effect-acp/compat";
import type * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import type * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import type * as AcpSessionRuntime from "@t3tools/provider-acp/server/AcpSessionRuntime";
import {
  AcpProviderCapabilitiesV2,
  makeAcpAdapterV2,
  type AcpAdapterV2Flavor,
  type AcpAdapterV2RuntimeInput,
} from "@t3tools/provider-acp/server/adapter";
import { makeProviderFailure } from "@t3tools/provider-core/server/failure";
import type { DshSettings } from "../settings.ts";
import {
  applyDshModelSelection,
  DSH_DRIVER_KIND,
  dshLaunchPermissionMode,
  dshPermissionDisposition,
  makeDshAcpRuntime,
  withDshLaunchModeGuard,
} from "./acpSupport.ts";

const isAcpRequestError = Schema.is(EffectAcpErrors.AcpRequestError);
const USAGE_LIMIT_PATTERN =
  /\b(?:ACCOUNT_QUOTA|QUOTA|rate[_ -]?limit(?:ed)?|too many requests|insufficient[_ -]?balance|429|402)\b/i;

const DshProviderCapabilitiesV2 = {
  ...AcpProviderCapabilitiesV2,
  sessions: {
    ...AcpProviderCapabilitiesV2.sessions,
    supportsModelSwitchInSession: true,
  },
  tools: {
    ...AcpProviderCapabilitiesV2.tools,
    supportsMcpTools: true,
  },
} satisfies OrchestrationV2ProviderCapabilities;

export function dshPromptFailure(cause: unknown) {
  const isQuotaError = isAcpRequestError(cause) && USAGE_LIMIT_PATTERN.test(cause.errorMessage);
  return makeProviderFailure({
    cause,
    ...(isAcpRequestError(cause) ? { message: cause.errorMessage, code: String(cause.code) } : {}),
    class: isQuotaError ? "usage_limit" : "provider_error",
  });
}

export interface DshAdapterV2Options {
  readonly instanceId: Parameters<typeof makeAcpAdapterV2>[0]["instanceId"];
  readonly settings: DshSettings;
  readonly environment: NodeJS.ProcessEnv;
  readonly selfInvocation: SelfInvocation;
  readonly nativeLogging?: Parameters<typeof makeAcpAdapterV2>[0]["nativeLogging"];
  readonly testHooks?: Parameters<typeof makeAcpAdapterV2>[0]["testHooks"];
  readonly onSessionConfigurationUpdate?: (
    configOptions: ReadonlyArray<EffectAcpSchema.SessionConfigOption>,
  ) => Effect.Effect<void>;
  readonly makeRuntime?: (
    input: AcpAdapterV2RuntimeInput,
  ) => Effect.Effect<
    AcpSessionRuntime.AcpSessionRuntime["Service"],
    EffectAcpErrors.AcpError,
    ChildProcessSpawner.ChildProcessSpawner | SecureRandom.SecureRandom | Scope.Scope
  >;
  readonly assertComplete?: Effect.Effect<void, EffectAcpErrors.AcpError>;
}

function makeDshAcpAdapterFlavor(options: DshAdapterV2Options): AcpAdapterV2Flavor {
  const makeRuntime = (input: AcpAdapterV2RuntimeInput) => {
    const permissionMode = dshLaunchPermissionMode(input.runtimePolicy);
    if (options.makeRuntime !== undefined) {
      return options
        .makeRuntime(input)
        .pipe(Effect.map((runtime) => withDshLaunchModeGuard(runtime, permissionMode)));
    }
    const { runtimePolicy: _runtimePolicy, processEnvironment, ...runtimeInput } = input;
    return makeDshAcpRuntime({
      ...runtimeInput,
      settings: options.settings,
      environment: { ...options.environment, ...processEnvironment },
      permissionMode,
    });
  };

  return {
    driver: DSH_DRIVER_KIND,
    runtimeHarness: "DeepSeek Harness",
    capabilities: DshProviderCapabilitiesV2,
    makeRuntime,
    replyEndsWithUsageUpdate: true,
    lockSessionModeToPolicy: true,
    sessionModeForPolicy: dshLaunchPermissionMode,
    permissionDisposition: dshPermissionDisposition,
    applyModelSelection: ({ runtime, modelSelection }) =>
      applyDshModelSelection(runtime, modelSelection),
    promptFailure: dshPromptFailure,
    ...(options.onSessionConfigurationUpdate === undefined
      ? {}
      : {
          onSessionConfigurationUpdate: (configOptions) =>
            options.onSessionConfigurationUpdate!(configOptions).pipe(Effect.as(null)),
        }),
    ...(options.assertComplete === undefined ? {} : { assertComplete: options.assertComplete }),
  };
}

export const makeDshAdapterV2 = Effect.fn("makeDshAdapterV2")(function* (
  options: DshAdapterV2Options,
) {
  return yield* makeAcpAdapterV2({
    instanceId: options.instanceId,
    flavor: makeDshAcpAdapterFlavor(options),
    selfInvocation: options.selfInvocation,
    ...(options.nativeLogging === undefined ? {} : { nativeLogging: options.nativeLogging }),
    ...(options.testHooks === undefined ? {} : { testHooks: options.testHooks }),
  });
});
