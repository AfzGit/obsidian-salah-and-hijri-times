# Architecture and maintenance notes

## Runtime boundaries

The Obsidian entry point is `main.ts`. It owns plugin lifecycle, commands, settings, the status bar, minute-aligned countdown updates, and notification scheduling. Startup network work is deferred until `workspace.onLayoutReady()`.

`main.ts` is a typed entry point. It owns plugin lifecycle, commands, settings, the status bar, minute-aligned countdown updates, and notification scheduling. Startup network work is deferred until `workspace.onLayoutReady()`. Portable logic belongs in `src/*`; keep `main.ts` focused on Obsidian/UI wiring. Saved settings are merged into `DEFAULTS` shallowly, so nested objects (Iqama rules, prayer offsets, notification rules) and arrays (custom times, notification history) are cloned or merged explicitly in `onload()`.

The settings tab overrides `getSettingDefinitions()` with an empty list and renders imperatively through `display()`. It builds a top-aligned horizontal flex tab bar (Location, Prayer times, Calendar, Iqama and times, Status bar, Notifications, Other) above the active panel, with a divider between the bar and the panel; the bar wraps onto additional rows when space is tight. `activeTab` is instance state, and `refreshAtCurrentScroll()` re-renders only that panel while restoring the pane's `scrollTop`; changing a setting therefore never resets the view to the top or the first tab. Clicking a different tab intentionally scrolls the new panel to the top. This keeps the dynamic Iqama rows and modal editors working while satisfying the official lint rule for Obsidian 1.13+; `display()` remains the fallback for older app versions.

Pure calculations are kept independent from Obsidian APIs so they can run under Node's test runner:

- `src/time.ts` parses, formats, and compares local clock times.
- `src/time-wheel.ts` defines the time-picker row geometry and exact scroll offsets.
- `src/hijri-date.ts` handles rollover policy, location-local dates, and shifted Gregorian conversion dates.
- `src/schedule-events.ts` combines prayer times, Iqama rules, Friday Jumu'ah entries, and valid custom events.
- `src/jumuah.ts` resolves Khutbah/Jumu'ah Iqama rules and detects reference cycles.
- `src/islamic-events.ts` defines special-day periods, computes highlights, finds the next/previous event date, formats notices, and provides the default colour palette.
- `src/hijri-reminders.ts` implements the once-per-month reminder policy.
- `src/calendar-data.ts` validates API date records, computes fasting/Jummah markers, and derives Islamic midnight and Last Third from Maghrib/Fajr.
- `src/prayer-times.ts` and `src/calendar.ts` make HTTP requests through Obsidian's `requestUrl()` API.

`src/ui-icons.ts` centralises Lucide icon insertion: text buttons receive an icon before their label without losing the text, headings get an accent icon, and inline labels such as the calendar date and status bar can use the same helper. `src/location.ts` uses IP geolocation only when no coordinates are saved or when the user explicitly requests detection. It tries `ipwho.is`, then `ipapi.co`, with a 10-second timeout per provider so one stalled request cannot block startup or the fallback. `parseIpLocation()` in `src/coordinates.ts` accepts numbers or numeric strings, rejects missing/null/out-of-range values, and rejects `0,0` as a provider placeholder. `src/location-picker.ts` searches Open-Meteo and ignores stale responses when a newer query has been entered.

## Prayer and Hijri schedule

The AlAdhan API supplies the prayer times and Hijri date. The plugin sends the configured calculation method and coordinates. The plugin evaluates Maghrib using the saved location timezone. It requests Hijri conversion for the location-local Gregorian date shifted by the configured offset and optional post-Maghrib day. This avoids relying on the timings endpoint's `adjustment` query parameter (which returned the same Hijri date for -1, 0, and +1 in live checks) and preserves API-defined 29/30-day month transitions. Prayer timings remain from the unshifted local Gregorian date.

Sunset is not a separate prayer event in the schedule. Maghrib is the sunset prayer and is the only evening prayer/Iqama entry.

Islamic midnight is calculated halfway from Maghrib to the next Fajr, and Last Third is calculated two-thirds of the way through the same night. Both are derived locally, appear in the daily schedule and calendar details, and have no Iqama rule. Iqama rules can be disabled, fixed, or offset; Tahajjud Qiyam can use either Last Third or Fajr as its base. The Iqama editor and the settings tab share one renderer and the same fixed-layout table, so every rule row has identical label, dropdown, and value columns in both places; per-row `Setting` controls used to start at different x positions because each dropdown sized itself to its selected option. The dropdown keeps a fixed width and the value cell reserves a fixed button slot, so the time field ends at the same x on every row.

Jumu'ah support adds Khutbah start and Jumu'ah Iqama rows below a separator after the Iqama rows. Both are hidden when Jumu'ah is disabled. On Fridays, an enabled Jumu'ah adds a separate orange row alongside Dhuhr in the schedule, the status-bar tooltip, and the calendar detail; the two Jumu'ah times can offset from Dhuhr or from each other. `resolveJumuahTimes()` resolves references with a visited set, so a mutual offset cycle yields a dash rather than infinite recursion.

## Calendar data flow

The calendar has two navigation modes. Gregorian mode requests one Gregorian month; Hijri mode requests one Hijri month. The API response contains both dates for each day and determines whether the Hijri month has 29 or 30 days. `mapCalendarDates()` preserves the returned day count and rejects impossible date values. The UI adds leading weekday blanks and trailing empty cells to fill a fixed six-week grid; it never invents a 30th Hijri date.

The calendar cache is in memory, keyed by endpoint, month, coordinates, calculation method, and Hijri adjustment. It holds at most 24 month responses. The navigation is right-aligned as `[previous] [month dropdown] [next]`; the dropdown offers 12 months either way and re-centres on the displayed month after each jump, with a fixed width so month-name changes do not shift the arrows. The selected day shows Fajr, Sunrise, Dhuhr, Asr, Maghrib (sunset), Isha, Midnight, and Last Third; on Friday, an orange Jumu'ah line is added alongside Dhuhr when enabled. Its heading keeps the date on the left and right-aligns the matching special-event name in bold. The current day gets the `salah-calendar-today` class plus `aria-current="date"`; its accent-tinted background, accent border, and brighter text keep it visible while highlight markers remain independent. While a month loads, 42 placeholder cells reserve the six-week footprint so the modal cannot collapse or shift its controls; loaded months keep the same footprint with trailing blanks.

Calendar labels use civil midnight exclusively, even when the daily schedule rolls over after Maghrib. `loadMonth()` applies only `hijriOffset`; it must not import the schedule's Maghrib rollover, or today's label advances one day after sunset. When sunset rollover is configured, the modal deliberately does not seed its Hijri month from the daily schedule, because that date is already rolled over; it resolves the midnight-based month from the calendar data instead.

`highlightsForDay()` combines independent sources: special-day definitions, Jumu'ah, Monday/Thursday fasting, Ayyam al-Bid, and optional individual weekdays. Special definitions are data ranges (for example Ramadan 1–30, the last ten nights 20–30, and each holy-month start), so the same table drives highlighting, the legend, and notifications. The strongest priority supplies the main tint; lower-priority highlights still appear as coloured dots, and Ramadan 30 uses a split tint for the last-ten-nights and potential-Eid colours. The legend lists every category and every special event present in the displayed month. Its items are toggle buttons: clicking one updates the shared calendar-highlight settings, persists through the plugin callback, and redraws the grid without another request. The calendar registers modal-scoped shortcuts: T/D go to today, N/P move to the next/previous special event, S switches the month style, Shift+Arrow or Shift+H/L change the month, and Arrow or H/J/K/L move the day selection. Form fields keep their native key handling. Event navigation uses `findSpecialEventDate()` to compute the next or previous special-event date without fetching every intervening month; it validates the target against the API's actual 29/30-day month length before navigating, and in Gregorian mode maps the Hijri target back to its shifted Gregorian day. A permanent disclaimer explains that future Hijri dates are estimates and that the offset may need adjusting.

## Cross-platform behavior

The manifest sets `isDesktopOnly` to `false`. Runtime code avoids Node.js and Electron APIs. All external HTTP requests use `requestUrl()`, which is the Obsidian-supported path for desktop and mobile and avoids renderer CORS restrictions. Timers and audio use browser APIs; audio degrades quietly when the platform has no AudioContext implementation. Calendar layout and settings adapt to narrow screens.

`version-bump.mjs` uses Node's filesystem API, but it is a developer-only release script and is not bundled into `main.js`.

## Notifications and status bar

The status bar is rendered from the user template. Only the countdown span receives a dynamic CSS custom property for its configurable color. Countdown updates align to the next minute boundary; the slower schedule refresh uses the configured interval. Both timer handles are cleared when the plugin unloads.

Notification keys include the date, event kind, name, time, and reached/advance state. Calendar-event keys use `calendar|<id>` preferences and a daily deduplication key; period events such as Ramadan, the last ten nights, the first ten days of Dhu al-Hijjah, and Tashreeq notify on their first day only, while single-day events notify on their day. Saved keys prevent duplicate notices during refreshes and reloads. The key history is capped to the most recent 200 records.

The new-Hijri-month reminder is checked on every minute tick but only returns a key on day 1 at or after 03:00. The month key (`YYYY-MM`) is written before the notice opens, so closing or reloading cannot show it twice. The notice offers acknowledgement, an update-now path into the existing offset modal, and a permanent opt-out that can be reversed from settings.

Right-clicking the status bar opens a menu whose items call `commands.executeCommandById("<plugin-id>:<command-id>")` through `SalahPlugin.executeCommand()`. The menu offers **Update Iqama times**, **Set Hijri offset**, **View calendar**, and **Display prayer times**. The menu deliberately does not call modal methods directly, so keyboard shortcuts, the command palette, and the context menu all use the same command path. Obsidian's `onClickEvent()` helper binds both `"click"` and `"auxclick"`; the status-bar handler must ignore non-primary buttons, otherwise a right click opens the schedule modal first and the `"contextmenu"` event lands on the modal backdrop instead of the status bar.

The prayer-times modal reuses the same command executor for its **Update Iqama times**, **Set Hijri offset**, and **View calendar** buttons. The command modal opens over the schedule modal, matching how the time picker stacks over the Iqama editor. Because the buttons go through the command registry, a future change to any command automatically applies to the menu, the buttons, and the palette.

## Schedule modal layout

The prayer-times modal renders one `<table class="salah-schedule-table">` rather than one grid per row. Each row has four cells: prayer name (`<th scope="row">`), colon, prayer time, and Iqama time. The prayer-time cell is right-aligned, so `4:59 am` and `12:00 pm` end at the same x position and the Iqama brackets line up. Per-row grids could not do this: each row sized its own columns independently, so variable-length clock strings shifted the brackets. Custom daily times span the prayer-time and Iqama columns with `colspan="2"`. Midnight is a normal schedule row with `[—]` in the Iqama column because it has no Iqama. On Friday, when Jumu'ah is enabled, Dhuhr remains visible and an orange **Jumu'ah** row follows it; its main time is the Khutbah start and its bracket is the Jumu'ah Iqama. The same pair is used in the status-bar tooltip and the calendar detail.

## Time picker alignment

The time picker uses two native scroll containers. Five rows are visible at rest (up2, up1, middle, down1, down2) and there are two spacer rows above and below the values. With an odd visible-row count and `spacerRows = (visibleRows - 1) / 2`, the exact scroll offset for value `i` is `i * rowHeight` (38 px in the current CSS). `src/time-wheel.ts` owns that arithmetic and is unit-tested.

The modal does not centre rows by measuring `getBoundingClientRect()`: layout timing and sub-pixel scroll offsets previously left the wheel half a row off on open. Instead it waits for the first layout pass, assigns the exact `scrollTop`, and only then reveals the wheels (`is-ready`). CSS `scroll-snap-type: y mandatory`, `scroll-snap-align: center`, and a short settle debounce keep trackpad/touch scrolling on the same grid; intercepted mouse-wheel steps move by exactly one row. The row height, visible row count, and spacer count are written as CSS custom properties from the tested constants, with matching fallbacks in `styles.css`.

## Tests and builds

Run `npm test` for the pure unit tests. The suite covers time parsing and wraparound, countdown rounding, next-event selection, time-picker row geometry, Hijri rollover selection, 29/30-day month lengths, a 29-to-1 boundary, invalid dates, weekly/monthly fasting markers, Islamic special-day highlights, notification timing, and event-date navigation, Jumu'ah fixed/offset/reference-cycle resolution, Friday schedule replacement, new-month reminder policy, midnight and Last Third calculations, IP-location payload parsing, and Iqama/custom event construction.

Run `npm run build` before release. This first runs `tsc --noEmit`, then creates the Obsidian `main.js` bundle. `main.js` is ignored by Git; the release workflow builds it from source.

Run `npm run lint:obsidian` to check the source against the official `eslint-plugin-obsidianmd` recommended rules. The configuration also enables the type-checked TypeScript rules, so new `any` leaks or untyped API payloads fail the check. The repository currently reports zero errors and zero warnings.

## Release process

`.github/workflows/release.yml` runs on any pushed tag. It installs dependencies with `npm ci`, runs the tests, builds the plugin, verifies that the tag matches `manifest.json`, creates a build-provenance attestation, and publishes a GitHub release with `main.js`, `manifest.json`, and `styles.css` attached. The tag must match the manifest version exactly (for example `1.0.4`, without a `v` prefix).
