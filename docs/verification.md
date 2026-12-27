# Verification notes

These checks run as part of `npm test` (`tests/invariants.test.ts`). They focus on portable logic in `src/*`; Obsidian UI wiring and network transports are covered by `tests/fixed-bugs.test.ts` and the repository guards where they can be checked statically.

## Bounded exhaustive proofs

For finite domains the tests enumerate every input instead of sampling:

| Area | Domain checked | Invariant |
| --- | --- | --- |
| `src/time.ts` | All 1,440 minutes of a day | `parseTime(formatTime(m)) === m`; 12- and 24-hour forms map back to `m`. |
| `src/time.ts` | Offsets -4,000 to 4,000 | `formatTime` wraps consistently modulo 1,440. |
| `src/time.ts` | Wheel indices for 1–60 rows | `timeWheelIndexFromScroll(timeWheelScrollTop(i)) === i`. |
| `src/hijri-date.ts` | All minutes 0–1,439 | Maghrib rollover flips exactly at Maghrib; midnight mode and invalid Maghrib keep the configured offset. |
| `src/hijri-date.ts` | 3,000 random dates 1990–2040 and offsets -500 to 500 | `shiftGregorianDate` is an involution and matches UTC calendar arithmetic. |
| `src/calendar-data.ts` | Every day from 1999 to 2028 | `normalizeCalendarDateKey` accepts canonical and padded dates and rejects impossible days. |
| `src/calendar-data.ts` | Hijri days 0–32 × weekdays 0–6 | Monthly/weekly/Jumu'ah fasting markers match their definitions. |
| `src/calendar-fallback.ts` | Hijri years -2 to 5 × months 0–13 | Only valid Hijri months stay in Hijri mode; everything else falls back to Gregorian. |
| `src/islamic-events.ts` | Full special-day table | Special-day IDs are unique, dates are in range, options and colours cover every definition. |
| `src/hijri-reminders.ts` | Days 1–30 × hours 0–23 | The new-month reminder appears once on day 1 at or after 03:00. |

## Property and differential tests

- `locationDateParts` agrees with `Intl.DateTimeFormat` across 10 zones, random instants and DST windows.
- `nextOccurrenceInstant`, `createNextOccurrenceResolver`, `nextEvent` and `NextEventTracker` agree across zones, including every minute of three-day windows around spring-forward and fall-back transitions, backward clock jumps and changed event lists.
- `NextEventTracker` is a drop-in minute-tick replacement for `nextEvent`; it only recomputes when the target passes, time moves backwards, or events/timezone change.
- `RequestCache` keeps the newest response under fresh/cached races, removes failed requests, and deduplicates concurrent callers.
- `CoalescedWriter` persists the latest state in order under randomized schedule/flush interleavings.
- `mergeSettings` fills every nested default, clones nested objects, normalizes Jumu'ah references, migrates legacy `holy-month` keys and removes `Sunset` rules without sharing mutable defaults.
- `fetchJson` retries transient statuses and network errors up to the configured attempt count with linear backoff, and never retries permanent HTTP rejections.

## Counterexamples found and fixed

- `findSpecialEventDate({ year: 1, month: 1, day: 1 }, -1)` returned `{ year: 0, month: 12, day: 11 }`, an invalid Hijri year. Years below 1 are now skipped, so this returns `null`; regression coverage is in `tests/invariants.test.ts`.
- `NotificationLedger.keys(0)` returned every key because `slice(-0)` is `slice(0)`. Non-positive limits now return `[]`, and `notifications` returns a copy.
- A `RequestCache` loader that threw synchronously settled its async wrapper before `pending.set()` ran, leaving a permanently rejected promise that blocked retries. The pending entry is now registered before invoking the loader and cleaned up on every failure path; cached `undefined` values and LRU access on `undefined` values are also handled.
- DST fall-back overlaps were resolved inconsistently: `zonedDateTimeToInstant` depended on which offset iteration reached first, `nextOccurrenceInstant` could skip the second occurrence on the same day or return it when the resolver chose otherwise, and `NextEventTracker` could reuse stale overlap targets or break gap ties by sorting minutes. Wall-time matching now collects and validates all candidate instants, returns matches earliest-first, and `nextOccurrenceInstant` chooses the earliest candidate strictly after `now`; the tracker falls back to original event order on unstable days. Differential scanning around 2025/2026 transitions reported zero mismatches.
- `renderStatusTemplate` looked up tokens through the object prototype, so `{constructor}` leaked `function Object() { [native code] }`; unknown tokens now use an own-property check and stay literal.
- `shiftGregorianDate` emitted unpadded or non-4-digit years and `NaN-NaN-NaN` for huge offsets; it now validates 1–9999 bounds, supports 4-digit padding, and rejects overflow.
- Malformed persisted/API values are now rejected or normalized: Jumu'ah clock strings and non-integer offsets, configured/fallback sunset and invalid fixed/custom events, calendar Hijri day/year forms (`0`, `-5`, `1e1`, `0x10`, huge/Infinity values), invalid weekdays and mutable special-day arrays, schedule cache timezone/timings/invalid clock/Hijri ranges/adjustment settings, settings coordinates/offsets/rules/highlight booleans/scalar types, malformed prayer timings/Hijri dates, private calendar clock parsing (`0:99`), HTTP non-finite attempts, time-wheel non-finite/empty counts, fractional/non-finite clock formatting, and hex numeric input.
- `nextOccurrenceInstant` could return a past instant when a DST gap crossed local midnight (`Africa/Cairo`, 2025-04-24); it now resolves gap times to the first post-gap instant and searches future local days until a candidate is strictly after `now`.
- Years 0–99 were remapped to the 1900s by `Date`/`Date.UTC` in calendar and offset helpers; those paths now set full years explicitly. Year 0–99 calendar dates and 4-digit formatting are covered.
- Calendar empty-month caching, partial shifted-month fallbacks, mode-switch races, stale detail fetches after closing, batch/month footer prefetch, and location-picker timeout/status handling were fixed. Refresh intervals are capped at the browser timer limit, minute ticks reschedule in `finally`, failing refresh/settings revisions are discarded, location changes clear stale schedules, Maghrib rollover refreshes on time, and manual refresh failures always notify.

## Formal limits

The checks above are executable proofs over finite or sampled domains, not a machine-checked proof of the full TypeScript program. `Intl`/timezone database changes, Obsidian DOM behavior, browser audio, and live HTTP responses are outside the pure model and are covered by API contracts, integration expectations and static repository guards instead. A follow-up independent audit also exercised larger sampled domains (for example 580k+ `locationDateParts` comparisons, 4.1M night-time combinations, 188k+ shifted dates) and found no additional counterexamples after the fixes above; historical sub-second timezone offsets and every IANA zone/year were not swept.
