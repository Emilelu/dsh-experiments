# DSH context guard

A Host-only DeepSeek Harness bundle for long-context routes. It is deliberately
zero-dependency at runtime: it uses only the `llm`, `agents`, `agentPresets`,
and `sessions` services, so it keeps working when profile environment variables
are not available to plugin code.

## What it does

- Verifies the live model route against the configured context budget at
  startup and records the result in `reports/status.json`.
- Adds a conservative multilingual token preflight to ordinary loop requests.
  It counts ASCII at roughly four bytes per token and every non-ASCII character
  as one token, so CJK-heavy histories cannot slip past a chars/4 estimate.
- Replaces an oversized compaction request with bounded, fail-closed
  map/reduce summaries. Every auxiliary request has a UTF-8 byte cap; map and
  reduce levels have fixed call/level budgets; any provider error, timeout,
  cancellation, empty output, non-text output, or non-shrinking output aborts
  the whole checkpoint. The durable session log is never partially replaced.
- Requires a durable surface replacement before allowing another overflow
  recovery. With the route's bounded transient-only retry policy, a permanent
  `CONTEXT_WINDOW_EXCEEDED` error cannot loop forever.
- Writes only a small diagnostic status file. It never writes API keys,
  credentials, session content, or provider response bodies.

## Measured route

The `magpie-remote` / `xingchi/gpt-6.1-sol` route accepted a synthetic request
whose provider-reported usage was **921,467 prompt tokens**. A nearby larger
request was rejected with `context_length_exceeded`; the exact server boundary
is not claimed because narrow boundary probes also produced an upstream timeout
and an empty response. The bundle therefore uses **921,467** as a conservative
local declaration and reserves a further 128K output plus 65,536 headroom tokens
in its preflight.

The live profile route is configured separately in `cordis.patch.yml` with:

- `contextWindow: 921467`
- `retryPolicy.mode: normal`, three attempts for transient codes only
  (`EMPTY_RESPONSE`, `RATE_LIMIT`, `SERVER`, `TIMEOUT`, `TRANSPORT`).

The guard does not edit profile configuration itself; it verifies the values at
startup and refuses to claim readiness if they do not match.

## Configuration

The installed bundle patch enables `selfTest: false`. Set `selfTest: true` for a
single live verification of the compaction wrapper, then set it back to false.
`repairSessionId` is reserved for a one-time, explicit maintenance pass on an
idle live session; leave it empty for normal operation.

## Testing

```sh
npm test
node --check index.js
node --check summary-core.mjs
```

The tests use mock calls and a temporary report directory. They do not access
API credentials or session files. During development the live self-test was
also run against the real route: one reduce request transformed a 28,155-byte
synthetic transcript into a 365-byte checkpoint, and the plugin returned to
`ready`.
