import type { EnvironmentIssueEntry, HeldIssuePage } from "@t3tools/client-runtime/issue-list";
import {
  capitalizeTerm,
  normalizeSourceControlTokenHost,
  parseGitRemoteHost,
  readWatchedIssueProjects,
  sourceControlClients,
} from "@t3tools/client-runtime/source-control-clients";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { ProjectId, type EnvironmentId, type ServerConfig } from "@t3tools/contracts";

import { m, type MessageResolver } from "../../i18n/messages";

function projectHostKeys(project: EnvironmentProject, bindingHost: string): ReadonlyArray<string> {
  const remoteHost = project.repositoryIdentity?.locator?.remoteUrl
    ? parseGitRemoteHost(project.repositoryIdentity.locator.remoteUrl)?.host
    : undefined;
  return [
    ...new Set([bindingHost.toLowerCase(), ...(remoteHost ? [remoteHost.toLowerCase()] : [])]),
  ];
}

const PUBLIC_DEFAULT_HOSTS = new Set(["github.com", "gitlab.com", "linear.app"]);

export interface IssueHostFilterOption {
  readonly id: string;
  readonly host: string | null;
  readonly label: string;
}

export interface IssueProjectFilterOption {
  readonly id: string;
  readonly projectId: ProjectId | null;
  readonly environmentId: EnvironmentId | null;
  readonly host: string | null;
  readonly label: string;
}

export function watchedGitLabProjectId(host: string, projectPath: string): ProjectId {
  const authority = normalizeSourceControlTokenHost("gitlab", host).replace(/^http:\/\//iu, "");
  const scope = projectPath
    .trim()
    .replace(/^\/+|\/+$/gu, "")
    .toLowerCase();
  return ProjectId.make(`watched:gitlab:${authority}:${scope}`);
}

export function trackerDisplayName(tracker: string): string {
  const def = sourceControlClients.find(tracker);
  if (def) return def.label;
  // oxlint-disable-next-line t3code/no-untranslated-copy -- product brand name
  return tracker.toLowerCase() === "linear" ? "Linear" : capitalizeTerm(tracker);
}

export function isPublicDefaultIssueHost(host: string): boolean {
  return PUBLIC_DEFAULT_HOSTS.has(host.toLowerCase());
}

export function shouldShowIssueHost(
  entries: ReadonlyArray<EnvironmentIssueEntry>,
  held: ReadonlyMap<EnvironmentId, HeldIssuePage>,
): boolean {
  const hosts = new Set<string>();
  for (const page of held.values()) {
    for (const tracker of page.answer.trackers) {
      const host = tracker.host.toLowerCase();
      hosts.add(host);
      if (!isPublicDefaultIssueHost(host)) return true;
    }
  }
  for (const entry of entries) {
    const host = entry.host.toLowerCase();
    hosts.add(host);
    if (!isPublicDefaultIssueHost(host)) return true;
  }
  return hosts.size > 1;
}

export function buildIssueHostOptions(input: {
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly configs: ReadonlyMap<EnvironmentId, ServerConfig>;
  readonly held: ReadonlyMap<EnvironmentId, HeldIssuePage>;
  readonly selectedHost: string | null;
  readonly allLabel: string;
  readonly resolve?: MessageResolver;
}): ReadonlyArray<IssueHostFilterOption> {
  const byHost = new Map<string, { readonly host: string; readonly tracker: string }>();
  const add = (host: string, tracker: string) => {
    const authority = host
      .trim()
      .replace(/^https?:\/\//iu, "")
      .replace(/\/+$/u, "")
      .toLowerCase();
    if (!authority || byHost.has(authority)) return;
    byHost.set(authority, { host: authority, tracker });
  };

  for (const project of input.projects) {
    for (const binding of sourceControlClients.issueBindings(project.repositoryIdentity)) {
      const host =
        parseGitRemoteHost(project.repositoryIdentity?.locator?.remoteUrl ?? "")?.host ??
        binding.host;
      add(host, binding.tracker);
    }
  }
  for (const config of input.configs.values()) {
    for (const host of Object.keys(readWatchedIssueProjects(config.settings, "gitlab"))) {
      add(host, "gitlab");
    }
  }
  for (const page of input.held.values()) {
    for (const tracker of page.answer.trackers) {
      add(tracker.host, tracker.tracker);
    }
  }
  if (input.selectedHost !== null && !byHost.has(input.selectedHost.toLowerCase())) {
    add(input.selectedHost, "");
  }

  const trackersCount = new Map<string, number>();
  for (const item of byHost.values()) {
    trackersCount.set(item.tracker, (trackersCount.get(item.tracker) ?? 0) + 1);
  }

  const items = [...byHost.values()]
    .sort((a, b) => a.host.localeCompare(b.host))
    .map((item) => {
      const providerLabel = item.tracker ? trackerDisplayName(item.tracker) : "";
      const multiForProvider = (trackersCount.get(item.tracker) ?? 0) > 1;
      const showDomain = !isPublicDefaultIssueHost(item.host) || multiForProvider;
      const label =
        providerLabel && showDomain
          ? `${providerLabel} (${item.host})`
          : providerLabel || item.host;
      return { id: item.host, host: item.host, label };
    });

  return [{ id: "", host: null, label: input.allLabel ?? m("All platforms") }, ...items];
}

export function encodeIssueProjectOptionId(
  environmentId: EnvironmentId | null,
  projectId: ProjectId | null,
): string {
  if (environmentId === null || projectId === null) return "";
  return `${encodeURIComponent(environmentId)}=${encodeURIComponent(projectId)}`;
}

export function decodeIssueProjectOptionId(id: string): {
  readonly environmentId: EnvironmentId | null;
  readonly projectId: ProjectId | null;
} {
  if (!id) return { environmentId: null, projectId: null };
  const eq = id.indexOf("=");
  if (eq === -1) return { environmentId: null, projectId: null };
  return {
    environmentId: decodeURIComponent(id.slice(0, eq)) as EnvironmentId,
    projectId: decodeURIComponent(id.slice(eq + 1)) as ProjectId,
  };
}

export function buildIssueProjectOptions(input: {
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly configs: ReadonlyMap<EnvironmentId, ServerConfig>;
  readonly held: ReadonlyMap<EnvironmentId, HeldIssuePage>;
  readonly environmentLabels: ReadonlyMap<EnvironmentId, string>;
  readonly selectedHost: string | null;
  readonly selectedProjectId: ProjectId | null;
  readonly selectedEnvironmentId: EnvironmentId | null;
  readonly allLabel: string;
}): ReadonlyArray<IssueProjectFilterOption> {
  const options = new Map<string, IssueProjectFilterOption>();
  const localKeys = new Set<string>();
  const normalizedSelectedHost = input.selectedHost?.toLowerCase() ?? null;

  for (const project of input.projects) {
    const bindings = sourceControlClients.issueBindings(project.repositoryIdentity);
    if (bindings.length === 0) continue;
    const candidateHosts = new Set<string>();
    for (const binding of bindings) {
      for (const host of projectHostKeys(project, binding.host)) {
        candidateHosts.add(host);
        localKeys.add(`${project.environmentId}\0${host}\0${binding.scope.toLowerCase()}`);
      }
    }
    const remoteHost = project.repositoryIdentity?.locator?.remoteUrl
      ? parseGitRemoteHost(project.repositoryIdentity.locator.remoteUrl)?.host.toLowerCase()
      : undefined;
    const primaryHost = remoteHost ?? bindings[0]?.host.toLowerCase() ?? null;
    if (normalizedSelectedHost !== null && !candidateHosts.has(normalizedSelectedHost)) {
      continue;
    }
    const key = encodeIssueProjectOptionId(project.environmentId, project.id);
    if (!options.has(key)) {
      options.set(key, {
        id: key,
        projectId: project.id,
        environmentId: project.environmentId,
        host: primaryHost,
        label: project.title,
      });
    }
  }

  for (const [environmentId, page] of input.held) {
    for (const scope of page.answer.scopes ?? []) {
      const host = (scope.host ?? "").toLowerCase();
      if (normalizedSelectedHost !== null && host !== normalizedSelectedHost) continue;
      const key = encodeIssueProjectOptionId(environmentId, scope.projectId);
      if (!options.has(key)) {
        const local = input.projects.find(
          (p) => p.environmentId === environmentId && p.id === scope.projectId,
        );
        options.set(key, {
          id: key,
          projectId: scope.projectId,
          environmentId,
          host: host || null,
          label: local?.title ?? scope.scope,
        });
      }
    }
  }

  for (const [environmentId, config] of input.configs) {
    for (const [rawHost, paths] of Object.entries(
      readWatchedIssueProjects(config.settings, "gitlab"),
    )) {
      const host = normalizeSourceControlTokenHost("gitlab", rawHost)
        .replace(/^http:\/\//iu, "")
        .toLowerCase();
      if (normalizedSelectedHost !== null && host !== normalizedSelectedHost) continue;
      for (const scope of paths) {
        if (localKeys.has(`${environmentId}\0${host}\0${scope.toLowerCase()}`)) continue;
        const projectId = watchedGitLabProjectId(host, scope);
        const key = encodeIssueProjectOptionId(environmentId, projectId);
        if (!options.has(key)) {
          options.set(key, { id: key, projectId, environmentId, host, label: scope });
        }
      }
    }
  }

  if (input.selectedProjectId !== null && input.selectedEnvironmentId !== null) {
    const key = encodeIssueProjectOptionId(input.selectedEnvironmentId, input.selectedProjectId);
    if (!options.has(key)) {
      const fallback = input.projects.find(
        (p) => p.environmentId === input.selectedEnvironmentId && p.id === input.selectedProjectId,
      );
      options.set(key, {
        id: key,
        projectId: input.selectedProjectId,
        environmentId: input.selectedEnvironmentId,
        host: null,
        label: fallback?.title ?? input.selectedProjectId,
      });
    }
  }

  const labelCounts = new Map<string, number>();
  for (const item of options.values()) {
    labelCounts.set(item.label, (labelCounts.get(item.label) ?? 0) + 1);
  }
  const items = [...options.values()]
    .map((item) => {
      const envLabel = item.environmentId
        ? input.environmentLabels.get(item.environmentId)
        : undefined;
      return (labelCounts.get(item.label) ?? 0) > 1 && envLabel
        ? { ...item, label: `${item.label} · ${envLabel}` }
        : item;
    })
    .sort((a, b) => a.label.localeCompare(b.label));

  return [
    { id: "", projectId: null, environmentId: null, host: null, label: input.allLabel },
    ...items,
  ];
}
