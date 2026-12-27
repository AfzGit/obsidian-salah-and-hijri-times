# Performance notes

Reproduce the microbenchmark with `npm run bench:time` (Node on Linux; best of 30 runs over a simulated 24-hour day of 1,440 ticks with 14 events in `Asia/Kolkata`). The script verifies that `NextEventTracker` returns the same deltas as `nextEvent`.

## Results

Measured on this machine against the branch-start `main` (version 1.4.0) and the original `1.3.3` implementation:

| Path | Branch start (1.4.0) | Current | Change |
| --- | ---: | ---: | ---: |
| `nextEvent` (14 events, per minute tick) | ~1.81 µs/tick | ~1.6–2.8 µs/tick | ~0.7–1.1× (noisy CPU) |
| `NextEventTracker` (same full-day workload) | same as `nextEvent` | ~0.05–0.12 µs/tick | ~13–36× faster than 1.4.0 `nextEvent` |
| `locationDateParts` (stable timezone day) | ~1.0–1.3 µs | ~0.14–0.22 µs | ~5–9× faster |
| `nextEvent` vs original 1.3.3 | ~546 µs/tick | ~1.6–2.8 µs/tick | ~200–340× faster (most of this came from the earlier 1.4.0 work) |

Exact numbers vary by machine and CPU load; the ratios are what matter. The status-bar path now uses `NextEventTracker`, which computes the next event once per event transition instead of scanning every event on every minute tick. Generic `nextEvent` callers still get the faster timezone/date fast path, but not the cross-tick caching.

## Additional runtime improvements

- Status-bar template nodes are parsed and built once per template then updated in place when values change, instead of rebuilding the DOM every minute; status rendering is skipped while the status bar item is hidden.
- Notification checking builds its ledger/resolver only when a notice candidate exists, and each minute's tick schedules its next timeout in `finally` so one failing step cannot stop updates.
- Event/tooltip caches invalidate only when event-affecting settings change, not on cosmetic edits such as status template text or volume.
- Time-picker wheel items are cached per render instead of querying the DOM on every scroll/wheel step.
- Calendar previous/next month prefetch runs concurrently, and calendar detail fetches stop updating once the modal is closed.
- Calendar label cache keys include request settings only where needed; the fallback labels path uses the query-keyed full calendar cache.

## What still bounds performance

- Network calls are cached in memory for the session and only hit the service on startup/day/location/method changes or explicit refresh; after that, the dominant cost is Obsidian DOM work and minute timer scheduling.
- The calendar modal prefetches adjacent months and caches 48 months per layer; rendering 42 calendar cells is DOM-bound.
- `100×` from the immediately preceding 1.4.0 build was not reached for the full plugin because UI/DOM, minute-timer and network work dominate, and the tracker's per-tick floor is dominated by Date/timer overhead. The next-event status calculation itself improved by roughly 13–36× over 1.4.0 and ~200–340× over the original 1.3.3 calculation.

## Codebase size

The request to delete half the codebase without breaking anything was not met: removing 50% of the runtime would remove working features, and the vendored `.agents/skills` library (665 tracked files, ~42k lines, ~937k estimated tokens) was intentionally left untouched as third-party skill content. What changed instead:

- Shared HTTP retry/fetch plumbing moved into one module (`src/obsidian-http.ts`), removing duplicate request stacks from prayer and calendar code.
- Settings defaults/merging/migrations moved out of `main.ts` into tested pure code (`src/settings.ts`), removing ~90 lines from `main.ts`.
- New tracker, validation, guards, and tests added code overall; plugin runtime files (main + src + styles) grew from ~4,736 to ~5,300 lines after the audit fixes. The meaningful reduction is duplicated logic/duplicated prose, not total lines.
