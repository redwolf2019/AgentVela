# Upstream Sync Runbook

AgentVela tracks its own `origin` (`redwolf2019/AgentVela`) while occasionally merging vetted improvements from `pingdotgg/t3code`. Always preserve Git's two-parent merge history so future syncs keep an accurate merge-base.

## One-time remote setup

```sh
git remote add upstream https://github.com/pingdotgg/t3code.git
```

## Standard incremental merge

1. Fetch and inspect incoming commits against `HEAD`, then pin a specific audited commit SHA:

```sh
git fetch upstream main
git log --oneline HEAD..upstream/main
```

2. Start an uncommitted merge to the pinned SHA so exclusions and checks complete in a single atomic merge commit:

```sh
git merge --no-commit --no-ff <audited-sha>
```

For a batch limited to an explicit list of fixes, keep the current tree when starting the merge:

```sh
git merge --no-commit --no-ff -s ours <audited-sha>
```

Then port only the reviewed fixes and their regression tests. Before committing, record the starting
upstream SHA, the selected commits, and the deferred range. Both merge strategies record every
ancestor of the audited SHA; deferred changes will no longer appear in `HEAD..upstream/main`.

## Always-exclude checklist

Several excluded upstream changes may auto-merge without Git conflict markers. Audit `git diff --name-status HEAD` and `git log --oneline <merge-base>..<audited-sha>` explicitly before committing:

- **Clerk authentication**: Remove `@clerk/*` from `package.json`, `pnpm-workspace.yaml` (including `catalog`, `overrides`, `patchedDependencies`, and `minimumReleaseAgeExclude`), and any `patches/@clerk*` files.
- **Built-in telemetry and feedback**: Keep `AnalyticsService`, `relayTracing`, `FeedbackReport.ts`, `expo-observe`, and upstream telemetry docs deleted; revert upstream `DO_NOT_TRACK` / `isCiEnvironment` / `isRelayTracingEnabled` additions while keeping user-configured OTLP export in `packages/shared/src/otelEnvironment.ts`.
- **Legacy T3 Connect relay**: Keep `infra/relay/` removed and reject `T3 Connect` / `cloudflared` regressions across server, desktop IPC, contracts, and user docs; AgentVela uses `apps/relay/`.
- **Usage analytics and quota polling**: Keep the upstream Usage page, `usageLimitSources`, direct OAuth vendor quota scraping, `cliproxyApi`, and the mobile `SubscriptionUsage` widget deleted (removed because background polling or direct vendor HTTP requests with scraped OAuth tokens risk account bans). Keep AgentVela's separate context-window display, `UsageLimitRecoveryWorker` (passive 429 recovery), ChatGPT usage settings link, and AgentVela's strictly user-triggered, CLI/SDK-native `server.queryProviderUsage` check (local CLI/SDK only, 60s cooldown, in-memory cache, never polled in the background). Upstream fixes to excluded files arrive as modify/delete conflicts, and clean hunks can bring `usageLimitSources` branches into files such as `apps/server/src/settingsSecrets.ts`; strip them.
  AgentVela's [local usage statistics](../internals/18_local-usage.md) are an explicit exception: on-demand ccusage daily reports over existing connections are allowed. Older clients can still request local-file reads and the public LiteLLM price table. Do not replace them with upstream vendor HTTP, quota polling, or SDK/CLI discovery.
- **Upstream release bumps**: Keep AgentVela's own versions in `apps/{desktop,server,web,mobile}/package.json` and `packages/contracts/package.json`. Keep AgentVela's unified self-hosted release manifest updater (`packages/shared/src/releaseManifest.ts`) and workflow (`redwolf2019/AgentVela` standard runners); reject upstream `electron-updater`, `npmRelease`, `update-feed`, nightly/preview channels, and `expo-updates` EAS reactivation.
- **Marketing site**: Keep `apps/marketing/` deleted, with its scripts and config. AgentVela has no website, only the GitHub repository, and upstream's site carries its legal text, store listings, and community links. README screenshots live in `assets/screenshots/`.
- **Upstream distribution channels**: Keep App Store / Play Store links, the upstream Discord invite, and `npx t3` instructions out of `apps/web` and user-facing messages. AgentVela ships GitHub Release assets and the `agentvela` command; iOS is built from source.
- **CI runners**: Upstream workflows use Blacksmith runners and `setup-apt-mirrors`, which this repository does not have; jobs would queue forever. Keep the GitHub-hosted labels and keep the action deleted.
- **Branding and governance docs**: Preserve AgentVela's `README.md`, `README.zh-CN.md`, `AGENTS.md`, `CONTRIBUTING.md`, `SECURITY.md`, the AgentVela artwork in `assets/`, `apps/web/public/`, `apps/mobile/assets/`, and `apps/desktop/resources/`, and de-T3'd sections of `docs/user/*`. When upstream rewrites a de-T3'd doc, take the new text and re-apply the relay, branding, and removed-feature edits; keep AgentVela's own `faq`, `install`, `mobile-notifications`, `updating`, and `t3-connect-troubleshooting` pages. Check upstream-added docs for dead links to deleted pages and for `t3 connect` or `t3 feedback` commands.
- **Polish (`pl`) localization**: Exclude `apps/{desktop,mobile,web}/src/i18n/translations/pl.json`, and `pl` entries in `gt.config.json` / locale registries; retain the existing 10 locales (`de`, `en`, `es`, `fr`, `ja`, `ko`, `pt-BR`, `ru`, `sv`, `zh`).
- **Jira Cloud / Jira Service Management issue tracker**: Keep `packages/issue-tracker-jira/` deleted and exclude Jira registration, settings, RPCs, UI, docs, JSM internal notes, and Jira-only assignee search; keep Linear and other retained issue trackers.
- **Simlock device pool enhancements**: Exclude `SimlockDeviceHost` updates, device toolkit/panel Simlock pool changes, and `docs/user/devices.md` Simlock additions.
- **Self-hosted network defaults**: Preserve fail-closed privacy and mirror controls documented in [07_self-hosted-network-hardening.md](07_self-hosted-network-hardening.md) (no `app.t3.codes` fallbacks, no Google Favicon proxy, `enableProviderUpdateChecks: false` default, Expo OTA disabled by default, `ManagedPolicy` telemetry/SSH enforcement, custom vendor endpoint guards, and MCP connector disclosures).

## Selected changes through `50b07ed8c5`

Of the 459 commits in `fb8bd606a0..50b07ed8c5`, this merge ports five:

- `d089b47919` and `2f3b4e0d6b` add project folder mentions and citations from proposed plans.
- `90e07c699e` and `141853beda` fix slow folding in large mobile reviews and save the model effort chosen in the mobile picker.
- `87e2c1b38b` keeps subscriptions alive when an RPC client interrupts its stream, so the next session can deliver events.

The other 454 commits remain deferred. Use the original range to find them in future syncs.
The file-size exception for this batch covers the wiring and regression tests in existing oversized files.

## Selective fixes through `fb8bd606a0`

The range `defcc4d77a..fb8bd606a0` contains 361 commits. This batch ports only these nine:

- `eeb12a1bf4`, `28b572c589`, `d9515395e2`, `fb8bd606a0`: durable subscriptions, late route
  responses, offline snooze replay, and project settings scoped by environment and project ID.
- `d8f480add0`, `bf0a0cebda`, `399e8087a0`: private Codex model caches, task-folder rollback,
  and disabled auto-settle defaults when settings cannot be decoded.
- `a39f9b57cb`, `acd9812dca`: terminal startup retention, metadata removals, and bounded
  subscription delivery with snapshot recovery.

The other 352 commits in that range remain unported. Inspect the original range when selecting
later fixes; ancestry alone does not show whether a change is implemented. This includes the
performance fixes `589c443725`, `369c0a6e74`, `f891a3cb8c`, and `aaad3eb474`, which remain deferred.

This batch keeps existing module boundaries under an approved exception for necessary growth in
oversized implementation and test files. The exception applies only to these fixes; new files and
functions retain the normal size limits.

## Earlier deferred features

The merge history includes these upstream commits, but their features remain excluded:

- **MCP server and skill configuration** (`5f6bbfe579`, `87e1ca752b`, `fd8bb222c1`, `610aacf91c`): defer until plain environment variables and headers are redacted from MCP read/update responses. The upstream configuration decoder defaults these values to non-sensitive, so a hand-written credential can reach an agent through `t3_mcp_servers_read`. The project-level configuration extension does not fix this exposure.
- **Machine pressure warnings and resource details** (`70709c4d4d`, `9f887c5a39`, `eec21fa225`, `dd107651e0`, `0319f32a2c`, `51386fc226`, `517cbe5555`): defer the native collector changes, client warnings, and machine metrics exposed through MCP as one feature set.
- **Customizable sidebar rows** (`3952ee33ec`): defer the layout settings and persistence changes. A port must remove upstream Usage/quota and machine-pressure blocks, preserve AgentVela's context-window interface, and address oversized components. The later tooltip fix (`20c2b7bd84`) is adapted to the existing row layout.
- **GitLab CI logs and retries** (`1195af4b0d`) and **Forgejo auto-merge** (`35a76344eb`): defer to separate feature changes. Validate GitLab's token HTTP transport and self-hosted endpoints, and Forgejo's server capabilities and unknown auto-merge state before enabling them.

Reintroducing these features requires an explicit port of the excluded changes and their later fixes; merging a newer upstream commit alone will not bring them back. Keep the existing process resource monitor and unrelated MCP tools.

## Post-merge verification

1. **Dependencies and licenses**: Reset `pnpm-lock.yaml` from `HEAD` (`git checkout HEAD -- pnpm-lock.yaml`), regenerate with `vp i`, and run `vp run licenses:sync`.
2. **Translations**: Merge `apps/{web,mobile}/src/i18n/translations/*.json` at the JSON key level so deleted telemetry/T3 Connect keys are not resurrected, then run `vp run i18n:generate` in `apps/web` and `apps/mobile` to drop keys whose source was excluded, format with `vp fmt`, and verify with `vp run i18n:check`.
3. **MCP context budget**: Run `vp test run apps/server/src/provider/AgentContextBudget.test.ts` and update `apps/server/src/provider/agentContextBudget.json` only for expected intentional tool schema deltas.
4. **Migrations and hygiene**: Confirm zero unmerged paths, zero `@clerk/` references, and run `Migrations.test.ts` whenever new SQLite migrations arrive.
5. **Changed checks**: Ensure the Node version pinned in root `package.json` (`engines.node`) is active on `PATH` ahead of older Node binaries, then run:

```sh
vp run check:changed origin/main
```

Pass `origin/main` explicitly because adding `upstream` introduces a second remote `main` ref. Set `GIT_CONFIG_GLOBAL=/dev/null` for the run when your global Git config has `url.*.insteadOf` rewrites; they change remote URLs that `GitVcsDriver` tests assert. Compare any remaining failures with the same test files on the pre-merge `HEAD` before treating them as merge regressions. Do not push automatically; review the merge commit locally first.
