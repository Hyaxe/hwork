# Usage and limits

**Settings, Usage** has three views: Limits, Cost and Tokens. The last two share one report, `workspace.analytics`.

## Two scopes

| Scope | Counts | Source |
| --- | --- | --- |
| `all`, "This computer" | everything Codex and Claude did here, also outside hwork, plus hwork runs of other providers | session files and `usage_details` |
| default, "Only hwork" | finished turns in hwork threads | `usage_details` |

`all` never adds hwork's own runs of a provider whose session files it reads, because those files hold them already. It lists no threads. Without session folders both scopes are the same.

## Session files

`electron/ledger` reads `CODEX_HOME/sessions`, `CODEX_HOME/archived_sessions` and `CLAUDE_CONFIG_DIR/projects`, or `~/.codex` and `~/.claude`. It never writes there.

- `formats.cjs` takes time, model, folder, session, speed and token counters from a line. Prompts, replies and tool output are not kept.
- `store.cjs` saves them in `usage.sqlite` in the profile. Each request has a hashed key, so content blocks, resumed and forked sessions count once. A file continues where the last read ended. A file that was rewritten is read again. `.jsonl.zst` works too.
- `worker.cjs` runs all of it off the main thread and ends after 90 idle seconds.
- `index.cjs` starts a read only when Cost or Tokens is open or refreshed. It reads the period and the one before it. A read less than a minute old is reused. Deleting `usage.sqlite` only means reading again.

## The report

Call `workspace.analytics` with `{days, scope?, hidden?, provider?, folder?, thread?, model?}`. `days` is 7, 30, 90 or 365 local calendar days ending today, 1 for the last 24 clock hours, or 0 for all time. The response has totals, the preceding period of equal length, days, hours for `days: 1`, breakdowns by provider, model, project and thread, `prices`, `aliases`, `pricesDate`, recent limits and `reading`. All time returns active dates only and an empty comparison. `threads` in a total counts sessions. A session started in a subfolder counts for the project that holds it.

hwork's own scope includes finished local turns, also failed, interrupted and stopped ones. Imported messages, copied fork history and live turns are excluded. Agents count as turns. Each provider process exposes a `metrics()` snapshot, which `record(turnId, model, snapshot)` saves with the turn. Old total-only records count toward tokens with no invented split.

- Input is uncached. Output includes reasoning. Input, cache reads, cache writes and output add up to the total. Never add reasoning twice.
- Codex reports input inclusive of cache. Claude reports cache reads and writes separately. OpenCode step counters and costs accumulate, and a missing step cost makes the cost of the run unknown.

## Prices

The first that exists wins:

1. A price saved in **Model prices**, also over a reported cost.
2. The cost the CLI reported, including zero.
3. `electron/ledger/prices.json`, which knows context tiers, fast modes and one-hour cache writes.

Anything else is unpriced and shown as such. The figures are API equivalents and differ from a subscription bill. Cache savings are the difference to the full input price.

`prices.json` is built from LiteLLM's list with `node scripts/update-prices.mjs`. Run it before a release. hwork never downloads prices.

- `{op: 'price', price: {provider, model, input, output, cacheRead, cacheWrite}}` saves four nonnegative USD rates per million tokens. They apply to past use too. `{op: 'deletePrice', price: {provider, model}}` undoes it.
- `{op: 'alias', alias: {provider, model, target}}` counts one model as another, for a private or renamed one. An empty target undoes it.
- `{op: 'prices', models}` returns the listed rates.

A run without a known model is `CLI default`. Mixed Claude results are `Multiple models`.

## Provider limits

The status strip shows the 5h and weekly windows of every provider that is installed, turned on and able to report them: Codex and Claude. Other providers show their local token count once they have one. A provider that is turned off never appears.

`electron/limits.cjs` reads the limits when a window opens, every five minutes while one is visible, when it becomes visible again, and from the refresh button in **Settings, Usage, Limits**. A provider asked less than four minutes ago is skipped unless the user asks. CLIs start one after the other. Nothing runs while no window is open. The last known values are kept in the `limits` setting, so the strip is filled at once after a restart. Expired windows are hidden. Turns also update the values through the rate-limit events of each CLI. Switching or turning off a provider clears its values.

`electron/usage.cjs` holds the probes. Each one starts the configured CLI in the user's home directory, sends no prompt and creates no thread, so it uses no tokens. The CLI contacts its own service with its own sign-in.

- **Codex** runs `app-server` and requests `account/rateLimits/read`. The Codex-specific bucket wins over the generic snapshot. Missing durations fall back to five hours and one week, except for the monthly primary window on Free and Go plans. Windows without a reset time are omitted.
- **Claude** runs in stream-json mode with tools, hooks, settings and MCP servers off, and sends the `get_usage` control request. Percentages are 0 to 100 there and 0 to 1 in stream events. A window that has not started has no reset time and shows 0%. Model-specific weekly windows appear when the CLI names them. API keys have no windows.

A probe returns `{windows, plan, resets, expires}`. Windows are `{label, used, reset, minutes}` rows, with `reset` in milliseconds and 0 when unknown. Monthly spending caps are rows without `minutes`. It stops after 20 seconds, 256 frames, or 256 KiB (Codex) and 4 MiB (Claude) of output. stderr is discarded and failures give a generic error, never zero usage. The plan is one of a fixed list of names. No account or email leaves the module.

**Forecast** (`forecast` in `src/lib/settings/usage.ts`) extends the average rate of the window so far to its reset. It gives what would be left over, or when the limit runs out. It says nothing in the first 5% of a window. The white line marks what even use would leave. Both need `reset` and `minutes`.

**Saved resets** exist for Codex only. **Use a reset** asks first, then sends `account/rateLimitResetCredit/consume`. The request keeps its idempotency key until its outcome is known, so trying again after a lost answer cannot spend a second one. The demo simulates it.

The semantics follow H3 Code's `codexUsageLimits.ts` and `claudeUsageLimits.ts`. `tests/usage.test.mjs` and `tests/limits.test.mjs` use synthetic CLIs. The Claude request was also accepted by an installed CLI with an empty configuration folder and no network. Values from a signed-in account remain unverified.

## Maintenance

Run `node --test --test-concurrency=1 tests/analytics.test.mjs tests/ledger.test.mjs tests/provider-sessions.test.mjs tests/usage.test.mjs tests/limits.test.mjs`. `electron/demo/transcripts.cjs` writes the synthetic session files of the demo.

Adapted from H3 Code: `claudeUsage.ts` and `codexUsage.ts` for the formats, `usagePricing.ts` for the price rules, `usageBreakdown.ts` and the usage components of `apps/web` for what the screen offers. The drawing is hwork's own.
