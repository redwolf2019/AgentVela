import type {
  EnvironmentId,
  HostDiskMetrics,
  HostMetricsSnapshot,
  HostResourcesSnapshot,
} from "@t3tools/contracts";
import { ArrowDownIcon, ArrowUpIcon, HardDriveIcon, RefreshCwIcon } from "lucide-react";
import { useGT } from "gt-react";
import { formatBytes } from "../../lib/formatBytes";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../ui/popover";
import { Tooltip, TooltipTrigger, TooltipPopup } from "../ui/tooltip";
import { ThreadDetailsSection } from "./ThreadDetailsSection";
import { UsageRow } from "./ThreadDetailsUsage";
import { useHostMetrics } from "./useHostMetrics";

function Metric({ label, ratio, detail }: { label: string; ratio: number | null; detail: string }) {
  const gt = useGT();
  return (
    <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] gap-x-2 text-xs">
      <UsageRow
        label={label}
        fill={ratio === null ? null : Math.round(ratio * 100)}
        value={ratio === null ? gt("N/A") : `${Math.round(ratio * 100)}%`}
        tone={null}
        muted
        tooltip={detail}
      />
    </div>
  );
}

type DiskCapacity = Pick<HostDiskMetrics, "totalBytes" | "availableBytes">;

function diskRatio(disk: DiskCapacity | null | undefined) {
  return disk?.totalBytes && disk.availableBytes !== null
    ? 1 - disk.availableBytes / disk.totalBytes
    : null;
}

function useDiskCapacity(disk: DiskCapacity | null | undefined) {
  const gt = useGT();
  return disk?.totalBytes && disk.availableBytes !== null
    ? gt("{used} / {total} used", {
        used: formatBytes(disk.totalBytes - disk.availableBytes),
        total: formatBytes(disk.totalBytes),
      })
    : gt("N/A");
}

function DiskRow({ disk, current }: { disk: HostDiskMetrics; current: boolean }) {
  const gt = useGT();
  return (
    <div className="border-border/60 py-2.5 first:pt-0 last:pb-0 [&+&]:border-t">
      <div className="mb-1 flex min-w-0 items-center justify-between gap-3 text-xs">
        <span className="min-w-0 break-all font-medium">{disk.mountPoints[0]}</span>
        {current ? (
          <span className="shrink-0 text-2xs text-muted-foreground">{gt("Project disk")}</span>
        ) : null}
      </div>
      <DiskCapacityRow disk={disk} label={gt("Capacity")} />
    </div>
  );
}

function DisksPopover({
  disks,
  projectDiskId,
}: {
  disks: readonly HostDiskMetrics[] | null;
  projectDiskId: string | null;
}) {
  const gt = useGT();
  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button
            size="icon-micro"
            variant="ghost-muted"
            aria-label={gt("View all disks")}
            disabled={!disks}
          />
        }
      >
        <HardDriveIcon />
      </PopoverTrigger>
      <PopoverPopup width="md" padding="compact" align="end">
        <div className="mb-3">
          <PopoverTitle>{gt("Mounted volumes")}</PopoverTitle>
        </div>
        <div className="max-h-80 overflow-y-auto">
          {disks?.length ? (
            disks
              .toSorted((a, b) => Number(b.id === projectDiskId) - Number(a.id === projectDiskId))
              .map((disk) => (
                <DiskRow key={disk.id} disk={disk} current={disk.id === projectDiskId} />
              ))
          ) : (
            <p className="text-xs text-muted-foreground">
              {gt("No mounted volumes are available.")}
            </p>
          )}
        </div>
      </PopoverPopup>
    </Popover>
  );
}

function DiskCapacityRow({
  disk,
  label,
  detail,
}: {
  disk: DiskCapacity | null | undefined;
  label: string;
  detail?: string | undefined;
}) {
  const capacity = useDiskCapacity(disk);
  const ratio = diskRatio(disk);
  return (
    <div className="grid grid-cols-[auto_minmax(1rem,1fr)_auto] gap-x-2 text-xs">
      <UsageRow
        label={label}
        fill={ratio === null ? null : Math.round(ratio * 100)}
        value={capacity}
        tone={null}
        muted
        tooltip={detail ?? capacity}
      />
    </div>
  );
}

function MetricsGrid({ snapshot }: { snapshot: HostResourcesSnapshot }) {
  const gt = useGT();
  const used = snapshot.totalMemoryBytes - snapshot.availableMemoryBytes;
  const memory = snapshot.totalMemoryBytes > 0 ? used / snapshot.totalMemoryBytes : null;
  return (
    <>
      <div className="grid grid-cols-2 gap-x-1">
        <Metric
          label={gt("CPU")}
          ratio={snapshot.cpuUtilization}
          detail={
            snapshot.cpuUtilization === null
              ? gt(
                  "CPU usage is unavailable while the environment establishes a sampling baseline.",
                )
              : gt("CPU usage visible to this environment.")
          }
        />
        <Metric
          label={gt("Memory")}
          ratio={memory}
          detail={
            memory === null
              ? gt("Memory capacity is unavailable in this environment.")
              : gt("{used} / {total} used", {
                  used: formatBytes(used),
                  total: formatBytes(snapshot.totalMemoryBytes),
                })
          }
        />
      </div>
      <DiskCapacityRow
        disk={snapshot.metrics?.diskTotal}
        label={gt("Disk")}
        detail={
          snapshot.metrics?.diskTotal
            ? undefined
            : gt(
                "Total disk capacity is unavailable because storage could not be read or shared space could not be identified reliably.",
              )
        }
      />
    </>
  );
}

function NetworkSpeeds({ metrics }: { metrics: HostMetricsSnapshot | undefined }) {
  const gt = useGT();
  const status = useMetricsStatus(metrics);
  return (
    <Tooltip>
      <TooltipTrigger render={<div tabIndex={0} />}>
        <div className="mt-1 flex items-center justify-between gap-3 px-2.5 text-xs tabular-nums">
          <span className="flex items-center gap-1" aria-label={gt("Upload speed")}>
            <ArrowUpIcon className="size-3 text-muted-foreground" aria-hidden />
            {metrics?.network
              ? `${formatBytes(metrics.network.transmittedBytesPerSecond)}/s`
              : gt("N/A")}
          </span>
          <span className="flex items-center gap-1" aria-label={gt("Download speed")}>
            <ArrowDownIcon className="size-3 text-muted-foreground" aria-hidden />
            {metrics?.network
              ? `${formatBytes(metrics.network.receivedBytesPerSecond)}/s`
              : gt("N/A")}
          </span>
        </div>
      </TooltipTrigger>
      <TooltipPopup>
        {status ??
          gt(
            "Combined traffic on identified external interfaces; duplicate network layers are excluded.",
          )}
      </TooltipPopup>
    </Tooltip>
  );
}

function HostMetricsBody({
  snapshot,
  status,
  label,
}: {
  snapshot: HostResourcesSnapshot | null;
  status: string | null;
  label: string;
}) {
  const gt = useGT();
  return (
    <div>
      <Tooltip>
        <TooltipTrigger
          render={
            <p tabIndex={0} className="mb-1 truncate px-2.5 text-2xs text-muted-foreground" />
          }
        >
          {snapshot?.metrics ? `${label} · ${snapshot.metrics.hostname}` : label}
        </TooltipTrigger>
        <TooltipPopup>
          {gt(
            "Resources visible to the current session environment, including container or WSL limits.",
          )}
        </TooltipPopup>
      </Tooltip>
      {status ? (
        <p className="px-2.5 text-2xs text-muted-foreground" role="status">
          {status}
        </p>
      ) : snapshot ? (
        <>
          <MetricsGrid snapshot={snapshot} />
          <NetworkSpeeds metrics={snapshot.metrics} />
          <MetricsStatus snapshot={snapshot} />
        </>
      ) : null}
    </div>
  );
}

function HostMetricsActions({
  query,
  snapshot,
}: {
  query: Omit<ReturnType<typeof useHostMetrics>, "setElement">;
  snapshot: HostResourcesSnapshot | null;
}) {
  const gt = useGT();
  return (
    <>
      {query.error ? (
        <Button
          size="icon-micro"
          variant="ghost-muted"
          aria-label={gt("Retry host resources")}
          onClick={query.refresh}
          disabled={query.isPending || !query.enabled}
        >
          <RefreshCwIcon />
        </Button>
      ) : null}
      <DisksPopover
        disks={snapshot?.metrics?.disks ?? null}
        projectDiskId={snapshot?.metrics?.projectDiskId ?? null}
      />
    </>
  );
}

function useMetricsStatus(metrics: HostMetricsSnapshot | undefined) {
  const gt = useGT();
  return !metrics
    ? gt("Update this environment to see disk and network metrics.")
    : metrics.collectorStatus === "unavailable"
      ? gt("Host resource collection is unavailable. Retrying automatically.")
      : metrics.networkStatus === "sampling"
        ? gt("Sampling network speed…")
        : metrics.networkStatus === "unavailable"
          ? gt(
              "Network speed is unavailable: counters or interface topology could not be read reliably.",
            )
          : null;
}

function MetricsStatus({ snapshot }: { snapshot: HostResourcesSnapshot }) {
  const status = useMetricsStatus(snapshot.metrics);
  return status ? (
    <p className="mt-2 px-2.5 text-2xs text-muted-foreground" role="status">
      {status}
    </p>
  ) : null;
}

export function ThreadHostMetrics({
  environmentId,
  cwd,
}: {
  environmentId: EnvironmentId;
  cwd: string | null;
}) {
  const gt = useGT();
  const { setElement, ...query } = useHostMetrics(environmentId, cwd);
  const snapshot = query.error ? null : query.data;
  const status = !query.allowed
    ? gt("Host resources require diagnostics access.")
    : !query.connected
      ? gt("Environment disconnected.")
      : !query.enabled
        ? gt("Updates paused while this panel is in the background.")
        : (query.error ?? (snapshot ? null : gt("Loading host resources…")));
  return (
    <ThreadDetailsSection
      ref={setElement}
      headingId="thread-details-host-resources-heading"
      title={gt("Host resources")}
      actions={<HostMetricsActions query={query} snapshot={snapshot} />}
    >
      <HostMetricsBody snapshot={snapshot} status={status} label={query.environmentLabel} />
    </ThreadDetailsSection>
  );
}
