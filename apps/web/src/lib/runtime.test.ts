import { PRIMARY_LOCAL_ENVIRONMENT_ID } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import * as PrimaryEnvironmentHttpClient from "../environments/primary/httpClient";
import { __setPrimaryHttpRunnerForTests, runPrimaryHttp } from "./runtime";

afterEach(() => {
  __setPrimaryHttpRunnerForTests();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("runPrimaryHttp", () => {
  it("recovers on a later call after desktop bootstrap is initially missing", async () => {
    let bootstraps: Array<{
      readonly id: typeof PRIMARY_LOCAL_ENVIRONMENT_ID;
      readonly httpBaseUrl: string;
      readonly wsBaseUrl: string;
    }> = [];

    vi.stubGlobal("window", {
      location: { origin: "agentvela://app", protocol: "agentvela:", href: "agentvela://app/" },
      desktopBridge: {
        getLocalEnvironmentEnabled: () => true,
        getLocalEnvironmentBootstraps: () => bootstraps,
      },
    });

    const checkClient = Effect.gen(function* () {
      const client = yield* PrimaryEnvironmentHttpClient.PrimaryEnvironmentHttpClient;
      return client !== undefined;
    });

    await expect(runPrimaryHttp(checkClient)).rejects.toThrow(/unsupported protocol/);

    bootstraps = [
      {
        id: PRIMARY_LOCAL_ENVIRONMENT_ID,
        httpBaseUrl: "http://127.0.0.1:4321",
        wsBaseUrl: "ws://127.0.0.1:4321",
      },
    ];

    await expect(runPrimaryHttp(checkClient)).resolves.toBe(true);
  });
});
