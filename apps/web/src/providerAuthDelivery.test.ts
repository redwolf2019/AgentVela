import { EnvironmentId, ProviderInstanceId } from "@t3tools/contracts";
import { codexAuthDeliveryUrl } from "@t3tools/shared/codexAuthHandoff";
import { expect, it, onTestFinished, vi } from "vite-plus/test";

const state = await vi.hoisted(async () => {
  const { Atom, AtomRegistry } = await import("effect/reactivity");
  const tasks: Array<() => void> = [];
  return {
    tasks,
    registry: AtomRegistry.make({
      scheduleTask: (task) => {
        tasks.push(task);
        return () => {};
      },
    }),
    presentation: Atom.make<{ connection: { phase: string } } | null>(null),
    unreachable: Atom.make(false),
    run: vi.fn(),
    toast: vi.fn(),
  };
});

vi.mock("@t3tools/client-runtime/state/runtime", () => ({ runAtomCommand: state.run }));
vi.mock("./components/ui/toast", () => ({ toastManager: { add: state.toast } }));
vi.mock("./i18n/messages", () => ({ m: () => "Sign-in unavailable" }));
vi.mock("./rpc/atomRegistry", () => ({ appAtomRegistry: state.registry }));
vi.mock("./state/presentation", () => ({
  environmentPresentations: { presentationAtom: () => state.presentation },
  environmentUnreachableAtom: () => state.unreachable,
}));
vi.mock("./state/server", () => ({ serverEnvironment: { completeProviderAuth: "complete" } }));

import { startProviderAuthDelivery } from "./providerAuthDelivery";

function setup() {
  state.registry.reset();
  state.tasks.length = 0;
  state.run.mockReset().mockResolvedValue({ _tag: "Success" });
  state.toast.mockReset();
  const returnUrl = "http://127.0.0.1:5173/welcome#agents:remote";
  const authorizationUrl = new URL("https://auth.openai.com/api/accounts/authorize");
  authorizationUrl.search = new URLSearchParams({
    client_id: "dynamic_agent_client",
    response_type: "code",
    redirect_uri: "http://127.0.0.1:54213/auth/callback",
    state: "a".repeat(43),
    code_challenge_method: "S256",
    code_challenge: "b".repeat(43),
  }).toString();
  const location = new URL(
    codexAuthDeliveryUrl(
      {
        authorizationUrl: authorizationUrl.toString(),
        returnUrl,
        environmentId: EnvironmentId.make("remote"),
        instanceId: ProviderInstanceId.make("codex"),
        flowId: "flow-test",
      },
      `http://127.0.0.1:54213/auth/callback?code=one-time-code&state=${"a".repeat(43)}`,
    ),
  );
  const replaceState = vi.fn();
  vi.stubGlobal("window", { location, history: { state: null, replaceState } });
  onTestFinished(() => {
    state.registry.reset();
    state.tasks.length = 0;
    vi.unstubAllGlobals();
  });
  return { replaceState, returnUrl };
}

function flush() {
  for (let task = state.tasks.shift(); task !== undefined; task = state.tasks.shift()) task();
}

it.each(["connected", "unavailable"] as const)(
  "waits for discovery, then finishes once when the destination becomes %s",
  (destination) => {
    const { replaceState, returnUrl } = setup();
    startProviderAuthDelivery();
    expect(replaceState).toHaveBeenCalledExactlyOnceWith(null, "", returnUrl);
    expect(state.run).not.toHaveBeenCalled();
    expect(state.toast).not.toHaveBeenCalled();

    if (destination === "connected") {
      state.registry.set(state.presentation, { connection: { phase: "connected" } });
    } else state.registry.set(state.unreachable, true);
    flush();
    expect(state.run).toHaveBeenCalledTimes(destination === "connected" ? 1 : 0);
    expect(state.toast).toHaveBeenCalledTimes(destination === "unavailable" ? 1 : 0);
    if (destination === "connected") {
      expect(state.run).toHaveBeenCalledWith(
        state.registry,
        "complete",
        expect.objectContaining({ environmentId: "remote", input: expect.any(Object) }),
        { reportFailure: false },
      );
    }

    state.registry.set(state.presentation, null);
    state.registry.set(state.unreachable, false);
    flush();
    state.registry.set(state.presentation, { connection: { phase: "connected" } });
    state.registry.set(state.unreachable, true);
    flush();
    expect(state.run).toHaveBeenCalledTimes(destination === "connected" ? 1 : 0);
    expect(state.toast).toHaveBeenCalledTimes(destination === "unavailable" ? 1 : 0);
  },
);
