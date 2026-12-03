# Local usage boundaries

Each selected environment serves its own daily ccusage report over the existing AgentVela connection. The server runs a fixed command under its OS account when the Usage page requests data. The daily RPC requires `terminal:operate` because npx can download and execute a package.

```mermaid
flowchart LR
  View[Usage page] -->|Daily report RPC| Host[Each selected environment]
  Host -->|Read local history| CLI[ccusage]
  CLI -->|Daily token and cost totals| Host
  Host -->|Validated daily rows| Summary[Shared client aggregation]
  Summary --> View
```

AgentVela runs each Antigravity instance with a profile under `<stateDir>/providers/antigravity`, which ccusage does not search by default. The server sets `ANTIGRAVITY_DATA_DIR` to that directory plus the server's own `ANTIGRAVITY_DATA_DIR` roots, or plus ccusage's default Antigravity roots when the variable is unset, because setting the variable replaces those defaults. Keep the default list in `antigravityUsageRoots` in step with ccusage.

The server bounds command output, validates daily rows, and fills inactive dates in the 30-day report. Each environment uses its own time zone. The client selects the last 1, 7, or 30 dates from each report before adding totals by date. Equal histories from different environments count once per environment. The client takes the daily total directly from ccusage because the token categories can omit an unattributed remainder.

Only successful current reports contribute to fresh totals. A cached preview carries its timestamp while fresh data loads. Clients connecting to a server without the daily RPC show a read failure for that host.

## Earlier clients

The record-scan and price RPCs still serve earlier clients under `filesystem:read`. The remaining constraints apply to those endpoints.

Source discovery includes the normal Codex and Claude Code CLI history locations independently of explicit provider instances, which store overrides. Configured instances add their directories and are associated with matching default sources. Sources without a configured instance have an empty instance-ID list; discovery never creates provider settings.

Source identities include the persisted environment identity and canonical local directory identity. Native record identities and aliases are hashed independently of the environment so copied records can be deduplicated. Unknown identities are retained with an uncertainty indicator. Never replace this with time proximity or content similarity. Per-environment figures retain each environment's membership in a duplicate group, while the combined total counts the group once.

A scan enumerates current files before consulting its cache. Cached normalized records are reusable only while file identity, size, modification/change times and SQLite WAL metadata match. The in-memory cache is bounded, and interrupted or changing files cannot publish a complete cached read. There is no durable usage ledger. Client previews are explicitly stale and cannot be substituted for an offline or failed environment's fresh result.

JSON projection excludes prompt and tool content. JSONL is streamed with a 512 KiB selected-metadata limit per line; SQLite uses read-only worker connections and pages. Antigravity metadata is limited to 64 MiB per row. Invalid, oversized or unreadable data produces incomplete coverage. Cancellation stops later pages and closes the worker; an in-flight native SQLite query may need to finish before worker termination completes.

Antigravity reads generation metadata before steps, reusing model names by numeric model ID within that database scan. Missing or conflicting mappings retain `antigravity-model-<id>`. The lookup stores at most 1,024 IDs and ignores names beyond the 256-character wire limit. Name resolution does not establish request identity or change token counts.

Token channels are disjoint: uncached input, cached input, cache creation and output. Reasoning is a subset of output. Missing timestamps remain undated rather than using file modification time. Pricing never uses a transcript's reported cost. Missing prices return an unpriced record, including multi-call aggregates that cross a context-tier threshold without individual request sizes.

The price service downloads only the two fixed public GitHub URLs, refuses redirects, limits each attempt to ten seconds and 16 MiB, and serializes concurrent refreshes. It caches validated prices under the server state directory. No usage data is part of either request. Keep these constraints when porting upstream parsers or UI; upstream vendor quota polling and SDK-driven discovery remain excluded.
