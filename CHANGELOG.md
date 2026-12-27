# Changelog

## 1.4.2

- Fixed next prayers, countdowns, and reminders around daylight-saving clock changes so times near skipped or repeated hours resolve to the right moment instead of the previous day.
- Kept years 0–99 from being treated as 1900s dates and tightened Hijri, prayer, calendar, and settings validation so malformed saved or service data falls back safely.
- Saved prayer offsets, Hijri offset and rollover mode, and location name with the cached schedule so changing them no longer reuses stale times; discarded in-flight refreshes started before a settings change.
- Added automatic schedule refreshes at Maghrib when using Maghrib rollover, cleared old times and timers when the location changes, and made manual refresh failures always notify.
- Improved calendar loading with a Retry button, rejection of empty or partial months, protection against stale mode and detail requests, and concurrent previous/next month prefetching.
- Reused status-bar elements between updates, skipped rendering while hidden, capped notification history and built it only when needed, compared advance reminders by location wall-clock minutes, and kept default notification rules when toggling events.
- Hardened location search with a 10-second timeout and HTTP error reporting, safer IP-location parsing, prayer-service response checks, and input validation for Iqama offsets, fixed times, the time picker, and the schedule modal.
- Fixed Jumu'ah dropdown self-references, strict Maghrib time matching, and prototype-key leaks in status templates.
- Strengthened development checks and release tooling with warning-free lint, a declared Node engine range, broader repository guards, folder-independent release-note and version scripts, newer GitHub Actions versions, and a `.gitattributes` file for consistent line endings.

## 1.4.1

- Fixed wrong countdowns and missed same-day occurrences when clocks fall back and an event time repeats.
- Added a reusable next-event tracker and faster timezone/date conversion, making status-bar next-prayer updates about 13–36× faster than 1.4.0 and over 200× faster than 1.3.3; added `npm run bench:time`.
- Fixed a stuck request-cache entry after an immediate loader failure, `NotificationLedger.keys(0)` returning all keys, a status-template prototype-token leak, and Gregorian date overflow.
- Hardened validation for prayer-service responses, Jumu'ah rules, settings merging, schedule caches, calendar Hijri dates, fast input parsing, retry attempts, and fallback events.
- Added 75 property tests for previously fixed bugs, invariant tests, and 14 executable repository checks with mutation proofs; `npm test` now auto-discovers every test file, and releases run `npm run verify`.
- Moved shared HTTP fetching and settings merging into tested modules, and added `docs/verification.md`, `docs/performance.md`, and `docs/agent-instructions-audit.md`.
- Trimmed `AGENTS.md` and project skills by about a third while replacing mechanical rules with scripts, guards, and tests.

## 1.4.0

- Greatly sped up countdown and next-prayer calculations by caching timezone offsets, parsing clock values faster, and reusing one time resolver per update.
- Cached prayer times, Hijri conversions, and tomorrow's Fajr in memory for the session, so periodic refreshes and setting changes reuse them instead of contacting the service again. **Refresh all prayer and Hijri times now** still fetches fresh data.
- Remembered the location timezone and reused the saved or restored schedule as a hint, avoiding an extra first request when the device and prayer location are on different calendar dates.
- Expanded the calendar cache and started prefetching the previous and next months after a month finishes loading, making month navigation faster.
- Ran the independent Hijri conversion and tomorrow's Fajr requests concurrently during a schedule refresh.
- Shared one time snapshot across each minute update, cached the status-bar tooltip with the event list, and avoided temporary objects in next-event calculations.
- Cleaned up the source by removing duplicated helpers and outdated comments while keeping existing behavior and features.
- Rewrote the README in plain language and moved detailed reference material into `docs/details.md`.
- Added the official `eslint-plugin-obsidianmd` check to the release workflow so tagged releases are linted before publishing.

## 1.3.3

- Retried prayer-time and calendar requests when the prayer service answers a temporary 503, instead of giving up on the first failure.
- Retried a failed refresh automatically after 30 seconds, so times recover without waiting for the next scheduled refresh.
- Replaced Obsidian's raw "Request failed" text with a message naming the service and status, and noted when the last saved times are still on screen.

## 1.3.2

- Fixed cancelled notification changes still taking effect; toggling an event's at-time and in-advance columns no longer reverts the other.
- Prevented duplicate Islamic calendar reminders just after midnight by keying them to the Hijri day, and refresh the schedule when the local date changes so the status bar stops showing yesterday's times.
- Kept a manually chosen location when an in-flight IP lookup finishes, and stopped pending lookups from writing settings after the plugin unloads.
- Cancelled a queued refresh when the location changes or is saved, avoiding a duplicate request.
- Stopped blank coordinate and minute fields from saving as zero, and refreshed the settings panel after saving manual coordinates.
- Used the 24-hour setting in notification messages and custom-time descriptions.
- Showed "—" for a disabled Khutbah instead of Dhuhr's time.
- Fell back to Gregorian months instead of labelling the Gregorian year as a Hijri year.
- Kept the event-notification grid from clipping on narrow screens.
- Added project-local agent skills for committing, pulling, version bumps, GitHub releases, and copying builds into the vault.
- Documented the GitHub and Forgejo remotes, the Forgejo TLS workaround, and the difference between a release and a vault copy.
- Excluded the vendored agent skill bundles from ESLint so `npm run lint:obsidian` stays green.

## 1.3.1

- Added a **High-latitude adjustment** setting (middle of the night, one-seventh of the night, or angle-based) and send it to the prayer and calendar services.
- Calculated Islamic midnight and Last Third from the next day's Fajr instead of the Fajr that already passed, in both the daily schedule and calendar day details.
- Made the calendar open, switch styles, and jump to today using the saved location's date, so it matches the today highlight across month boundaries.
- Updated the Obsidian typings, esbuild, TypeScript ESLint, and the Obsidian lint plugin; `npm audit` now reports zero vulnerabilities.

## 1.3.0

- Debounced and serialized settings writes so rapid edits persist in order, and deferred schedule refreshes so several changes produce one request.
- Persisted the last successful schedule and restored it on startup, then refreshed in the background. Cached data is rejected unless the location, calculation method, date, and age still match.
- Re-armed background refreshes after failures, coalesced overlapping requests, and limited notices to one per outage plus one on recovery.
- Added bounded calendar caching with in-flight request deduplication; failed shifted months are retried rather than cached.
- Switched shifted Hijri conversion to the lighter `gToH` and `gToHCalendar` endpoints, with automatic fallback to the full responses.
- Made countdowns, advance reminders, notification keys, and the new-month reminder use the saved location's timezone, including daylight-saving transitions.
- Marked today using the location-local date and removed trailing timezone annotations from calendar time rows.
- Cancelled time-picker frames and timers when the modal closes, and cached the configured event list and status-bar tooltip between unchanged renders.

## 1.1.2

- Renamed the **Open prayer calendar** command to **Open Calendar**.

## 1.1.1

- Replaced `Object.fromEntries()` when building the default special-event map with an explicitly typed loop, clearing the community review's unsafe-assignment and unsafe-call warnings.

## 1.1.0

- Added Lucide SVG icons across commands, settings tabs, modal headings, action buttons, calendar navigation, and location results.
- Reorganized plugin settings into a top-aligned wrapping flex tab bar with a divider below it, and preserve the active tab and scroll position when a setting changes.
- Added a **Detect current location by IP** command.
- Converted the settings-page Iqama section to the same fixed-layout table used by **Update Iqama times**, including the Jumu'ah separator and rows.
- Fixed the calendar's Hijri labels to use civil midnight only; the daily schedule's sunset rollover no longer shifts the calendar by a day after Maghrib.
- Added Friday Jumu'ah support with independent Khutbah and Jumu'ah Iqama rules, a Jumu'ah schedule row, and calendar-detail parity. Jumu'ah can be disabled for users who do not attend.
- Added calendar highlights for special Islamic days and periods, Jumu'ah, Monday/Thursday fasting, Ayyam al-Bid, and individual weekdays, each with its own toggle and colour using the built-in palette.
- Added a current-month event legend, 12-month jump dropdown, and Hijri accuracy disclaimer to the calendar.
- Kept the calendar's six-week grid height stable while a month loads, made each legend item a clickable highlight toggle that persists to settings, and added keyboard shortcuts for today, events, month style, months, and day movement. The selected-day heading now shows the matching event name in bold on the right.
- Added once-per-day calendar-event notices and a once-per-month new-Hijri-month reminder with acknowledge, update-now, and opt-out actions.
- Removed calendar-entry shadows, showed Dhuhr and an orange **Jumu'ah** row together on Fridays, made the pre-event list the only scrollbar, and enlarged the calendar-highlights editor.
- Holy months now have individual highlight toggles and colours, labelled **First of Muharram (Holy Month)**, **First of Rajab (Holy Month)**, **First of Dhu al-Qi'dah (Holy Month)**, and **First of Dhu al-Hijjah (Holy Month)**.

## 1.0.8

- Added a README gallery with screenshots of the calendar, commands, notifications, Iqama support, status bar customization, and countdown.
- Moved **Compatibility** and **Install for development** below the feature documentation and added `todo.md` to `.gitignore`. No plugin code changed in this release.

## 1.0.7

- Reworked the **Update Iqama times** editor into a fixed-layout table, so the prayer label, rule dropdown, time field, and buttons line up in the same columns on every row. Previously each dropdown sized itself to its selected option, which shifted the time field left or right.
- Renamed the Tahajjud offset option **Offset from dawn** to **Offset from Fajr**.
- Added the prayer names to the sentence-case lint brands so Fajr, Dhuhr, Asr, Maghrib, Isha, Sunrise, and Tahajjud keep their capitalization in UI text.

## 1.0.6

- Removed three CSS features that the community CSS lint reports as only partially supported: `scrollbar-width`, `mask-image`, and `display: contents`. The time picker fades its edge rows with gradient overlays, and the calendar day details use flex rows that keep every time right-aligned. Appearance and behaviour are unchanged.

## 1.0.5

- Restored the **Hijri** and **Iqama** capitalization in every user-facing label: the status-bar menu, prayer-times modal buttons, Iqama editor, settings, notices, and commands.
- Configured the official sentence-case lint rule to treat **Hijri**, **Iqama**, and **Salah** as proper nouns, so the project still passes with zero errors and zero warnings.

## 1.0.4

- Added **View calendar** to the prayer-times modal, alongside the existing Iqama and Hijri-offset actions.
- Added calculated **Midnight** (the midpoint between Maghrib and the next Fajr) to the daily schedule, status-bar tooltip, countdown events, and calendar day details. Midnight has no Iqama.
- Brightened the current day in the calendar with an accent-tinted background, accent border, and stronger text; it is also exposed as `aria-current="date"`.
- Hardened IP location detection: per-provider 10-second timeouts, explicit HTTP status checks, numeric-string coercion, rejection of missing/null/out-of-range and placeholder `0,0` coordinates, and a status-bar setup hint when detection fails.
- Added unit tests for midnight calculation and IP-location payload parsing.
- Rewrote the plugin entry point as fully typed TypeScript and added the official `eslint-plugin-obsidianmd` recommended configuration with `npm run lint:obsidian`. The project now passes with zero errors and zero warnings.
- Removed the two remaining `!important` declarations from `styles.css` in favour of scoped selectors, and added a tag-triggered GitHub Actions release workflow.
- Updated the README and architecture notes for the location flow, midnight, calendar highlighting, modal actions, and the automated checks.

## 1.0.3

- Added **Set Hijri offset** to the status-bar right-click menu, so all four quick actions now share the command registry.
- Rebuilt the prayer-times modal as a real table. The prayer-time column is right-aligned, so the Iqama brackets line up even when clock strings differ in length (`4:59 am` vs `12:00 pm`).
- Added **Update Iqama times** and **Set Hijri offset** buttons to the prayer-times modal. They execute the existing commands instead of duplicating modal logic.
- Updated the README and architecture notes for the new menu item, table layout, and modal buttons.

## 1.0.2

- Fixed the status-bar right-click menu. Obsidian's `onClickEvent()` binds both click and auxclick, so a right click previously opened the prayer-times modal before the context menu could appear. Non-primary buttons are now ignored by the click handler.
- Documented the `onClickEvent()`/`auxclick` quirk in the code and architecture notes.

## 1.0.1

- Fixed the time picker so the hour and minute wheels always rest on one of five aligned rows, with the selected value centred.
- Added a right-click menu to the status-bar countdown for updating Iqama times, viewing the calendar, and displaying prayer times.
- Documented the recovered-bundle entry point, nested settings merging, command delegation, and time-wheel geometry.
- Added unit tests for time-picker row geometry and padded Gregorian conversion dates.

## 1.0.0

- Initial Release
