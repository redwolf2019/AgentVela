# Upstream Sync Runbook

AgentVela tracks its own `origin` (`redwolf2019/AgentVela`) and takes vetted fixes from `pingdotgg/t3code` one commit at a time. Do not merge upstream.

## Why commits, not merges

The last two sync merges (`fb8bd606a0`, `50b07ed8c5`) recorded upstream ancestry but took 14 commits. Git therefore reports `50b07ed8c5` as the merge-base while about 806 upstream commits between `defcc4d77a` and `50b07ed8c5` are not in the tree. A plain `git merge` reads those as reverted on purpose and never brings them back. Against that base it also conflicts in about 1,100 files, against about 810 for the true base. Treat `defcc4d77a` as the last full merge, and decide whether a fix is already here from the code, not from ancestry.

## Workflow

1. Fetch the upstream head you audit and pin it:

```sh
git remote add upstream https://github.com/pingdotgg/t3code.git # once
git fetch upstream main
git update-ref refs/upstream-sync/pinned <audited-sha>
```

2. Sort the commits in `defcc4d77a..<audited-sha>` by what they fix: security, data loss, crash or hang first; resource use and performance next; ordinary UI fixes later; new features only when someone names them. Read each candidate's diff against this tree and record a verdict (`port`, `adapt`, `skip`, `absent`, `present`). Keep that table outside the repository, since it is a working record. Before porting, list later commits that touch the same files (`git log --oneline <sha>..<audited-sha> -- <files>`) to find prerequisites and follow-up fixes.
3. Port in a worktree beside the main checkout, one branch per batch, and remove the worktree after review:

```sh
git worktree add -b sync/<batch> ../AgentVela-<batch> <base>
```

4. Cherry-pick in upstream order with `git cherry-pick -x <sha>`, one upstream fix per commit. Keep the original author and the `(cherry picked from ...)` line. Drop AI `Co-authored-by` trailers. When part of a fix stays out, say so in the message body (`Not ported: ...`).
5. Run the checks below. Do not push or open a PR before a person has read the diff.

## Fork precedence

Where AgentVela has its own implementation, AgentVela wins.

- The same bug exists in the fork: fix it on the fork's structure. Rewrite the patch instead of copying upstream's file layout.
- Upstream changes a default, a layout or a trade-off the fork decided differently: keep the fork.
- Upstream fixes something the fork deleted or replaced (the always-exclude list below): skip it, and do not look for an analogue in `apps/relay`.
- Wholesale upstream changes (General Translation v12, Effect 4.2.0, the upstream test purge) are not prerequisites. A fix that needs a newer Effect API is flagged and decided case by case.

## Migrations

AgentVela's migration `121` is `QuickReplies`. The migrator only runs ids above the highest recorded one, so an upstream migration copied under its own number is skipped without an error. Renumber from `122`, add the migration test, and get each migration-bearing fix approved before porting it.

## Current state

Audited upstream head: `03aa57aa65` (Batches 1–7 covered through `797fc4471c`). Batch 1 (security and high-severity fixes, 24 commits plus 3 fork-side follow-ups) batch 2 (Claude, Codex and scheduling fixes, 27 commits plus 1 test fix) and batch 3 (Git and worktree operation safety, 26 commits plus 1 plumbing fix) are ported. Batch 2 leaves out `e3cfabeaf9`, which rewrites an Effect 4.2.0 pnpm patch and needs a decision on dependency files. Batch 3 leaves out `53988a546d`, which needs sequence-number changes in both clients. Batch 4 (workflow, preview, desktop, SSH and service fixes, 8 commits plus 1 test fix) is ported; it leaves out the process-launcher helper patches (`b7635d253c`, `bba81027ff`, `63130cf701`, `e3cfabeaf9`), which rewrite Effect's pnpm patch and belong with the decision on Effect 4.2.0. Batch 5 (draft, stash and autosave fixes for web and mobile, 19 commits plus 1 test fix) is ported. Two Android fixes that edit pnpm patches followed it: `d9a78c22cf` (`react-native-image-viewing`) and `7c34669e94` (`expo-sharing`), each carrying its patch, the `packageExtensions` entry, and the lockfile. The CLI and desktop updaters now redact every query value in mirror requests, which a re-check of batch 1 against upstream's final functions found missing. Batch 6 (the five fixes that need migrations, numbered from 122) waits for per-item approval; the shell-pid guard for settle-script writes in `ProjectSetupScriptRunner` belongs to `2bfbbbca77` in that batch. Batch 7 (low-severity fixes, 57 commits, one of them a partial pick and one written here) is ported on `sync/upstream-batch7`: server provider, orchestration and workflow fixes, web and mobile fixes for drafts, stashes, URLs and the composer, and worktree cleanup, restore and desktop fixes. It leaves out the worktree recovery chain for submodules (`2cd4074925` and its three follow-ups), the terminal long-input chain (`2e0b779c18`, `7b462d56b1`, `d1bcb92d39`, `9f5dc8d7ab`, which rewrites `TerminalManager` write), the fixes that need the process-launcher pnpm patches (`34337ac3bb`, `8c9654f3ec`, `62adefa2c3`), `e573bc473e` (revert without waiting for checkpoint capture), `7559944b6c` with `44fd41b474`, and a few cosmetic fixes (`1fd398ce6c`, `d723828622`, the stash menu modifier-key fixes, `4e8bee3c50`). Ledgers and reviews are in `~/codes/AgentVela-upstream-sync/batch7{a,b,c}-ledger.md` and `review-batch7{a,b,c}.md`. Batch 6 (the migration-bearing fixes) is ported on `sync/upstream-batch6` for the two groups the user approved: `062b288826` with `ffc7ba5153` as migration 122 (workflow receipts of pruned skipped runs) and `b429a6bc75` as migration 123 (pending outcome columns on scheduled tasks), with a migration test for each. The third group (`2bfbbbca77` and `193196e071`, pending settle scripts and the shell pid guard) was not approved and is not ported. Rolling back through the service update path is refused by `servicePreflight` once these migrations are recorded. Batch 8a (P0 data-safety, auth, launcher, desktop-update, and self-hosted networking fixes, 33 commits including fork-side adaptations for the release-manifest desktop updater, `agentvela` launchers, and case-insensitive empty-workspace restore) is ported on `sync/upstream-batch8a`. It leaves out `89286f98e6` and `c94657dc51` (tied to the deferred machine-pressure feature `70709c4d4d`), `3392a2b646` (absent `socketHeaders` bearer refactor), `e7f20c0d91` (re-homed after `9ee0d8b80e` in Batch 16a), `44363d1c01` (re-homed after nested-gitlink prerequisites `a9de8331bc` and `59cc490082` in Batch 14), and `919deb0185` with `8b316f9f3c` (deferred until after Batch 10a `[NBR]`). Batch 8b (P0 hang, deadlock, crash, and resource-leak fixes, 37 commits stacked on `sync/upstream-batch8a`, including fork-side adaptations for `ProjectionStore` `recentCommandRuns`, `AcpAdapterV2` same-runtime rollback `sessionEpoch` guard, `Sidebar` GT v11 `useStableCallback` stabilization, `DesktopEarlyElectronStartup` `hyprctl` probe short-circuit, and `PeerNameLookup` worker stdout/lifecycle hardening) is ported on `sync/upstream-batch8b`. It leaves out `92b5cd9e24` (re-homed after `9865bccaa4` in Batch 15a), `ee2db3f1fd` (re-homed after `9001fe92f1` in Batch 13a), and `453f2bf212` (re-homed after `dd0f472a53` in Batch 10c). Batch 9 (toolchain, dependency, and KaTeX lazy-load patch foundation, 7 commits stacked on `sync/upstream-batch8b`: `ea9da4fe29`, `d94f0c4771`, `9f2673ff58`, `119cf27dff`, `43c58fae01`, `e0663ac04f`, `161d82cbfc`) is ported on `sync/upstream-batch9`, staying on `effect@4.1.6` with `pnpm-lock.yaml` regenerated locally via `vp i`, dropping excluded `apps/marketing/vite.config.ts` from `9f2673ff58`, keeping `apps/web` `oxc-transform-react` at `~0.152.0` in `e0663ac04f` (deduplicating `@oxlint/plugins` `1.94.0 -> 1.96.0` while avoiding the `@vitejs/plugin-react@6.1.2` strict peer mismatch without excluded `apps/mobile-nitro`), and adding `patches/knip@6.53.0.patch` in `161d82cbfc` (`knip@6.34.0` was unpatched here). Batch 10a (`[NBR]` transport, compression, and config wire reduction, stacked on `sync/upstream-batch9`: prerequisite `1c05ccbc42` with `omitKeybindings` opt-in plus 7 `[NBR]` commits `f512f35ddf`, `a9fb0506a0`, `005e265698`, `f1f5c2b4ee`, `d7cdf038b0`, `6be57a8730`, `31b54575f6`, plus review follow-up `36adedf8a8` isolating same-session shell reloads via `subscribeDynamicWithInput` and stripping excluded `agentFeedback` from sparse settings) is ported on `sync/upstream-batch10a`, keeping `Connection.layerWithSelfHostedRelay` on web/mobile, keeping `effect@4.1.6`, and excluding `apps/mobile-nitro`, `traceRelayRequest`/`relayTracing`, `usageLimitSources`/`hostPressure`/`usageLimitsCommand`, `AnalyticsService`/`FeedbackStore`/`NpmRelease`, and absent TanStack Source media fetch (`#46476`). Batch 10b (`[NBR]` provider config deltas, scoped PR refreshes and incremental diagnostics, pruned off-window bounded snapshot messages, incremental terminal attach/coalescing and preview frame dedupe/pause, and targeted projection/thread-find/visit/activity churn reduction, stacked on `sync/upstream-batch10a`: 5 commits `4fcbd5596a`, `eb1265b8e5`, `282678e9c4`, `0c22301e27`, `63e3dfc951` plus review follow-up `7e9cc5b339` making `PullRequestService.invalidatedByMutation` uninterruptible via `Effect.onExit` and trimming dead helpers/comments) is ported on `sync/upstream-batch10b`, staying on `effect@4.1.6`, keeping `Connection.layerWithSelfHostedRelay`, wiring `apps/mobile/src/connection/background-activity.ts` to `@t3tools/client-runtime/rpc` `BackgroundActivity`, regenerating the new `PullRequestDetailPanel` activity-error translation across the 10 retained locales (`f73f0d9c207b9109`), keeping `compactItemBodies` deferred to Batch 10c, and excluding `UsageLimitSources`/`UsageService`/`UsageSummary`, mobile `SubscriptionUsage` widgets (`t3-widget-expiry`/`hasInstalledWidget`), `apps/mobile-nitro`, `AgentAwarenessRelay.test.ts`, and `pl.json`. Later batches follow the order in the workflow above.

## Always-exclude checklist

A cherry-pick can apply cleanly and still bring excluded code in, such as a dependency entry, a file the fork deleted, or a branch of a shared function. Read `git diff --name-status HEAD~1` after each pick and check it against this list:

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

## Earlier selective ports

These upstream commits were applied by hand before the commit-by-commit workflow, so Git does not show them as ported:

- `d089b47919`, `2f3b4e0d6b`: project folder mentions and citations from proposed plans.
- `90e07c699e`, `141853beda`: slow folding in large mobile reviews; the model effort chosen in the mobile picker.
- `87e2c1b38b`: subscriptions stay alive when an RPC client interrupts its stream.
- `eeb12a1bf4`, `28b572c589`, `d9515395e2`, `fb8bd606a0`: durable subscriptions, late route responses, offline snooze replay, project settings scoped by environment and project ID.
- `d8f480add0`, `bf0a0cebda`, `399e8087a0`: private Codex model caches, task-folder rollback, disabled auto-settle defaults when settings cannot be decoded.
- `a39f9b57cb`, `acd9812dca`: terminal startup retention, metadata removals, bounded subscription delivery with snapshot recovery.

Ancestry does not show whether a change is implemented. The performance fixes `589c443725`, `369c0a6e74`, `f891a3cb8c` and `aaad3eb474` remain deferred. The ports above kept existing module boundaries under an approved size exception for necessary growth in oversized files; the same exception applies to the fixes in a batch and to their regression tests, not to new files or functions.

## Earlier deferred features

The merge history includes these upstream commits, but their features remain excluded:

- **MCP server and skill configuration** (`5f6bbfe579`, `87e1ca752b`, `fd8bb222c1`, `610aacf91c`): defer until plain environment variables and headers are redacted from MCP read/update responses. The upstream configuration decoder defaults these values to non-sensitive, so a hand-written credential can reach an agent through `t3_mcp_servers_read`. The project-level configuration extension does not fix this exposure.
- **Machine pressure warnings and resource details** (`70709c4d4d`, `9f887c5a39`, `eec21fa225`, `dd107651e0`, `0319f32a2c`, `51386fc226`, `517cbe5555`): defer the native collector changes, client warnings, and machine metrics exposed through MCP as one feature set.
- **Customizable sidebar rows** (`3952ee33ec`): defer the layout settings and persistence changes. A port must remove upstream Usage/quota and machine-pressure blocks, preserve AgentVela's context-window interface, and address oversized components. The later tooltip fix (`20c2b7bd84`) is adapted to the existing row layout.
- **GitLab CI logs and retries** (`1195af4b0d`) and **Forgejo auto-merge** (`35a76344eb`): defer to separate feature changes. Validate GitLab's token HTTP transport and self-hosted endpoints, and Forgejo's server capabilities and unknown auto-merge state before enabling them.

Reintroducing these features requires an explicit port of the excluded changes and their later fixes; merging a newer upstream commit alone will not bring them back. Keep the existing process resource monitor and unrelated MCP tools.

## Post-port verification

1. **Dependencies and licenses**: when a ported fix changes manifests, reset `pnpm-lock.yaml` from `HEAD`, regenerate it with `vp i`, and run `vp run licenses:sync`. A fix that only edits a pnpm patch or a catalog entry still changes the lockfile.
2. **Translations**: translation keys are hashes of the source text and differ between General Translation versions. Keep AgentVela's catalogs, run `vp run i18n:generate` in `apps/web` and `apps/mobile` to create the new key, copy upstream's translated strings in by source text for the retained locales (`de`, `en`, `es`, `fr`, `ja`, `ko`, `pt-BR`, `ru`, `sv`, `zh`), and drop `pl`. The Chinese catalogs say 会话 for a thread. Verify with `vp run i18n:check`.
3. **MCP context budget**: run `vp test run apps/server/src/provider/AgentContextBudget.test.ts` and update `apps/server/src/provider/agentContextBudget.json` only for expected tool schema changes.
4. **Migrations**: run `Migrations.test.ts` whenever a migration lands.
5. **Changed checks**: put the Node version pinned in root `package.json` (`engines.node`) ahead of any older Node on `PATH`, then run:

```sh
CHECK_CHANGED_TIMEOUT=3300 vp run check:changed origin/main
```

Pass `origin/main` explicitly because adding `upstream` introduces a second remote `main` ref. The default 900-second limit kills the test step on a large batch. Set `GIT_CONFIG_GLOBAL=/dev/null` when your global Git config has `url.*.insteadOf` rewrites, because they change remote URLs that `GitVcsDriver` tests assert. A timeout is not a failure; a red test is, so compare it with the same file on the pre-batch `HEAD`. Under load, the SSH tunnel tests can pass 5 seconds and fail only on the default per-test timeout; rerun them with `--testTimeout=30000` before treating them as regressions. The browser tests need Playwright's Chromium; with a system Chromium, point Playwright's `executablePath` at it for a local run and do not commit that change.
