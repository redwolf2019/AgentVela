# Local usage boundaries

Local usage is derived from agent files, independently of AgentVela's thread store. The scanner must remain usable without provider credentials, agent processes, SDK initialization, or vendor usage APIs. The separate public price download is permitted only while a usage view requests it.

```mermaid
flowchart LR
  View[Desktop or Mobile] -->|filesystem:read RPC| Host[Each selected runtime environment]
  Host -->|read only| Files[Local agent history]
  Files -->|usage metadata only| Host
  Host -->|bounded record batches| Summary[Shared client aggregation]
  View -->|price snapshot RPC| PriceHost[One connected environment]
  PriceHost -->|fixed public GET| LiteLLM[LiteLLM price JSON on GitHub]
  PriceHost -->|bounded rate batches| Summary
  Summary --> View
```

The server owns file discovery, metadata projection, parser state and the file cache. The shared client owns cross-environment identity groups, time-zone buckets, price application and filters. UI components display those results. Both RPC methods use the existing filesystem-read authorization boundary; they are request streams, not subscriptions.

Source discovery includes the normal Codex and Claude Code CLI history locations independently of explicit provider instances, which store overrides. Configured instances add their directories and are associated with matching default sources. Sources without a configured instance have an empty instance-ID list; discovery never creates provider settings.

Source identities include the persisted environment identity and canonical local directory identity. Native record identities and aliases are hashed independently of the environment so copied records can be deduplicated. Unknown identities are retained with an uncertainty indicator. Never replace this with time proximity or content similarity. Per-environment figures retain each environment's membership in a duplicate group, while the combined total counts the group once.

A scan enumerates current files before consulting its cache. Cached normalized records are reusable only while file identity, size, modification/change times and SQLite WAL metadata match. The in-memory cache is bounded, and interrupted or changing files cannot publish a complete cached read. There is no durable usage ledger. Client previews are explicitly stale and cannot be substituted for an offline or failed environment's fresh result.

JSON projection excludes prompt and tool content. JSONL is streamed with a 512 KiB selected-metadata limit per line; SQLite uses read-only worker connections and pages. Antigravity metadata is limited to 64 MiB per row. Invalid, oversized or unreadable data produces incomplete coverage. Cancellation stops later pages and closes the worker; an in-flight native SQLite query may need to finish before worker termination completes.

Antigravity reads generation metadata before steps, reusing model names by numeric model ID within that database scan. Missing or conflicting mappings retain `antigravity-model-<id>`. The lookup stores at most 1,024 IDs and ignores names beyond the 256-character wire limit. Name resolution does not establish request identity or change token counts.

Token channels are disjoint: uncached input, cached input, cache creation and output. Reasoning is a subset of output. Missing timestamps remain undated rather than using file modification time. Pricing never uses a transcript's reported cost. Missing prices return an unpriced record, including multi-call aggregates that cross a context-tier threshold without individual request sizes.

The price service downloads only the two fixed public GitHub URLs, refuses redirects, limits each attempt to ten seconds and 16 MiB, and serializes concurrent refreshes. It caches validated prices under the server state directory. No usage data is part of either request. Keep these constraints when porting upstream parsers or UI; upstream vendor quota polling and SDK-driven discovery remain excluded.

New clients connected to an older server report a failed usage read if the RPC is unavailable. Existing clients require no storage migration. The new RPCs do not alter thread state, provider sessions or subscription checks.
