import { AuthDiagnosticsReadScope, type EnvironmentId } from "@t3tools/contracts";
import { useEffect, useState, useSyncExternalStore } from "react";
import { useEnvironment } from "../../state/environments";
import { useEnvironmentScope } from "../../state/session";
import { hostMetricsQuery } from "../../state/hostMetrics";
import { useEnvironmentQuery } from "../../state/query";

function subscribeForeground(notify: () => void) {
  document.addEventListener("visibilitychange", notify);
  window.addEventListener("focus", notify);
  window.addEventListener("blur", notify);
  return () => {
    document.removeEventListener("visibilitychange", notify);
    window.removeEventListener("focus", notify);
    window.removeEventListener("blur", notify);
  };
}

const foreground = () => document.visibilityState === "visible" && document.hasFocus();

export function useHostMetrics(environmentId: EnvironmentId, cwd: string | null) {
  const [element, setElement] = useState<HTMLElement | null>(null);
  const [inView, setInView] = useState(false);
  const active = useSyncExternalStore(subscribeForeground, foreground, () => false);
  const environment = useEnvironment(environmentId);
  const allowed = useEnvironmentScope(environmentId, AuthDiagnosticsReadScope);
  const connected = environment?.connection.phase === "connected";
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- observe panel visibility and disconnect the DOM observer on unmount
  useEffect(() => {
    if (!element) return;
    const observer = new IntersectionObserver(([entry]) =>
      setInView(entry?.isIntersecting ?? false),
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);
  const enabled = allowed && connected && active && inView;
  const query = useEnvironmentQuery(
    enabled
      ? hostMetricsQuery({
          environmentId,
          input: { metrics: { cwd } },
        })
      : null,
  );
  return {
    ...query,
    setElement,
    allowed,
    connected,
    enabled,
    environmentLabel: environment?.label ?? "",
  };
}
