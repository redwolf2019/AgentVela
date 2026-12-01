# Local agent usage

Open **Usage** beside **Issues** in the Desktop sidebar, or select **Usage** in the mobile navigation. Desktop opens a dialog; on mobile, the Back button returns to the previous tab or Settings.

Usage reads the agent history still stored on each connected environment, including CLI sessions started outside AgentVela. It does not start an agent or CLI, read a vendor account dashboard, or request subscription quotas. Remote environments return statistics over the existing AgentVela connection. Reading usage requires filesystem read access to that environment.

Codex and Claude Code history is discovered even when no corresponding provider instance has been saved in AgentVela. Configured instances contribute their additional history directories.

## Read the totals

The default range is seven days. Choose 24 hours, 30 days, 90 days, or all retained records. The chart groups the last 24 hours by hour and other ranges by day, using the viewing device's displayed time zone. In the token view, each bar shows the total across agents for that period. Scroll the chart horizontally to see all its bars on a narrow screen. Changing devices can move records between dates.

Expand an agent to see input, output, cache reads and writes, models, and environments. Reasoning tokens already included in output are not counted twice. Environment details describe each environment's records; a record copied between environments can appear in both details but counts once in the combined total when it has a reliable native identifier.

Deselect an environment to remove it from the total. Offline environments, failed reads, unsupported sources, and uncertain duplicate detection make the total incomplete. Missing data is not a confirmed zero. Open **Data sources** to distinguish missing records, unsupported formats, and read failures.

Opening Usage, changing the time range, or refreshing scans the selected environments. A cached preview shows its timestamp while fresh data loads. Failed or offline environments do not contribute old cached totals. Closing the dialog or leaving the mobile page stops further scanning; there is no background polling.

## Supported local history

| Agent       | Local source                                                         |
| ----------- | -------------------------------------------------------------------- |
| Codex       | Session and archived-session JSONL, including compressed transcripts |
| Claude Code | Project JSONL transcripts                                            |
| Grok Build  | Session update logs                                                  |
| Pi          | Session JSONL, including a configured session directory              |
| OpenCode    | Read-only local SQLite databases and legacy message JSON             |
| Antigravity | Read-only local SQLite generation and step metadata                  |

Configured agents without a verified local reader, including Cursor, Muse Code, Kiro, fx, and other ACP agents, remain listed as unavailable. An environment variable that refers to an unresolved external secret is not resolved to discover a history directory. The corresponding configured source is unavailable; ordinary local history can still be read.

Only retained files count. Once a deletion is confirmed by a successful scan, those records disappear from the total. A read error is reported separately. Records without usable timestamps can contribute to **All records**, but cannot appear in the trend or a dated range. Large or malformed metadata is reported as incomplete rather than silently treated as zero.

## Estimated cost

The USD estimate applies one current LiteLLM price snapshot to all selected environments and dates. It is an API equivalent estimate, not a subscription bill or the amount you paid. It covers token charges only. Unknown models, missing cache or speed prices, and aggregated calls whose context price tier cannot be determined remain unpriced.

Opening Usage downloads the public price table only when the cached snapshot is at least 24 hours old. **Update prices** forces an update. Automatic retries after a failure are limited to one attempt per minute. A failed download keeps the previous prices and their timestamp. Without a price snapshot, token statistics remain available.

The price download is the feature's only external request: a GET to the [LiteLLM price JSON](https://github.com/BerriAI/litellm/blob/main/model_prices_and_context_window.json), through GitHub's raw endpoint with its public contents endpoint as a fallback. It sends no usage, model selection, prompts, or account credentials. Closing Usage does not schedule future price updates.
