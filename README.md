# Salah and Hijri Times

بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ

An Obsidian plugin built for daily prayer times, Iqama, Hijri dates, calendar, and configurable reminders.

<img width="603" height="391" alt="2026-10-27_18-55" src="https://github.com/user-attachments/assets/c9182329-ef16-47f1-93c2-1f72fb4b97e1" />

## Gallery

| Calendar View | Commands |
|---|---|
| <img width="374" alt="Calendar View" src="https://github.com/user-attachments/assets/2eee42ca-c32b-4c35-aca2-c2f5a7960d53" /> | <img width="373" alt="Commands" src="https://github.com/user-attachments/assets/61511289-a262-4530-b568-18290cb257e6" /> |
| Notifications | Iqama Support |
| <img width="332" alt="Notifications" src="https://github.com/user-attachments/assets/5aa5d6a2-d1f6-4b21-bd83-0a982f6e4ddc" /> | <img width="378" alt="Iqama Support" src="https://github.com/user-attachments/assets/9d515dea-34e6-41ec-afe8-e480d08b0497" /> |
| Customize Status Bar | Countdown Support |
| <img width="323" alt="Customize Status Bar" src="https://github.com/user-attachments/assets/2f6a28ca-f038-4402-b7d4-2ab839824803" /> | <img width="335" alt="Countdown Support" src="https://github.com/user-attachments/assets/b5d13703-072b-449f-9cda-bc689a2366d7" /> |

## Features

- Show the next prayer, Iqama, or custom event and its live countdown in the status bar.
- Right-click the status bar countdown for quick actions: update Iqama times, set the Hijri offset, view the calendar, or display today's prayer times.
- Open a prayer schedule with prayer and Iqama times, the calculated Islamic midnight and Last Third, Hijri date, and location. On Friday, both Dhuhr and **Jumu'ah** are shown; the orange Jumu'ah row gives the Khutbah start and Jumu'ah Iqama times. The schedule aligns its time columns in a table and includes buttons for **Update Iqama times**, **Set Hijri offset**, and **View calendar**.
- Browse a calendar by Hijri month or Gregorian month, with independent highlights for special Islamic days, Jumu'ah, weekly and monthly fasting, and any chosen weekdays. Each highlight has its own colour. Select a day to see its prayer times, midnight, and Last Third.
- Jump up to 12 months in either direction from the calendar dropdown, and see the current month's special events in the legend.
- Get a once-per-day notice for enabled Islamic calendar events, plus a once-per-month reminder to check the Hijri offset against the local moon sighting.
- Configure prayer calculations, Hijri offset and rollover, Iqama and Jumu'ah rules, calendar highlights, custom daily times, countdown colors, and notifications.
- Lucide SVG icons clarify commands, settings tabs, modal headings, action buttons, calendar navigation, and location results.
- Search for a location or use approximate IP location detection from a command, the settings tab, or first launch.
- Restore the last successful schedule instantly on startup, then refresh in the background. The cache is accepted only for the same location, calculation method, and location-local day.
- Debounce and serialize settings writes and schedule refreshes, retry background refreshes automatically, and show one notice per outage instead of one per failed attempt.

## Commands

- **Set manual location**: search for and select a location.
- **Detect current location by IP**: approximate the current location from the network and save it.
- **Refresh all prayer and Hijri times now**: fetch a new schedule immediately.
- **Set Hijri offset**: add or subtract days from the calculated Hijri date.
- **Update Iqama times**: edit all Iqama rules, Jumu'ah support, Khutbah, and Jumu'ah Iqama in one modal.
- **Display prayer times**: open today's schedule.
- **Open Calendar**: browse Hijri- or Gregorian-month calendar views and view a selected day's prayer times.
- **Toggle status bar visibility**: show or hide the status bar item.

Right-clicking the status bar countdown opens a menu with **Update Iqama times**, **Set Hijri offset**, **View calendar**, and **Display prayer times**. The menu executes the commands above rather than duplicating their logic. The prayer-times modal shows the same **Update Iqama times**, **Set Hijri offset**, and **View calendar** actions as buttons.

## Settings

Plugin settings are organized into a top-aligned flex tab bar that wraps onto additional rows as needed: **Location**, **Prayer times**, **Calendar**, **Iqama and times**, **Status bar**, **Notifications**, and **Other**, with a divider below the tabs. Changing a setting keeps the selected tab and scroll position, so the view does not jump back to the top or the first tab.

## Location

On first launch, the plugin detects an approximate location from the public IP address. It requests `ipwho.is` and `ipapi.co` concurrently and uses the first valid response, with a 10-second budget per provider. Responses are validated: missing, null, out-of-range, and placeholder `0,0` coordinates are rejected. IP detection is coarse and can reflect a VPN or ISP egress point, so review the result in settings and set a location manually when accuracy matters.

If detection fails, the status bar shows a setup hint and the settings tab lets you search for a place, detect again, or enter coordinates directly.

Location search uses Open-Meteo's [Geocoding API](https://open-meteo.com/en/docs/geocoding-api) with a short debounce and stale-response guard. Coordinates are decimal degrees. New York City: latitude `40.7128`, longitude `-74.0060`. Find coordinates on [Google Maps](https://www.google.com/maps) or [OpenStreetMap](https://www.openstreetmap.org).

## Performance and reliability

Settings writes and schedule refreshes are debounced, and saves are serialized so an older asynchronous write cannot finish after a newer one. The last successful schedule is stored in plugin data and restored on startup before the first network request; it is rejected unless the location, calculation method, location-local date, and age still match. Background refreshes re-arm after both success and failure, so an offline startup retries automatically. Duplicate refreshes are coalesced and an in-flight sequence cannot overwrite a newer result.

Calendar months use a bounded in-memory cache with request deduplication: concurrent requests for the same month share one promise, and failed shifted months are not cached so a later visit retries them. Countdowns and notifications evaluate wall-clock times in the saved location's timezone, including daylight-saving transitions, rather than the device clock. Invalid or missing provider timezones fall back to the device clock.

## Status bar template

Default: `{next}: {time} ({countdown}) · {hijri}`.

Available tokens:

- `{next}`: next prayer, Iqama, or custom event name.
- `{time}`: event time.
- `{countdown}`: time remaining.
- `{hijri}` or `{hijri:dd/mm/yyyy}`: numeric Hijri date, such as `12/11/1448`.
- `{hijri:month}`: two-digit Hijri month number.
- `{hijri:long}`: Hijri date with month name.
- `{location}`: saved location name.

## Notifications and reminders

An Obsidian notice can appear when a prayer, enabled Iqama, or custom event is reached. Notices stay visible for 10 seconds. Optional sound is generated locally. Set separate advance reminders for prayer/custom events and Iqama; each event's reached-time and advance notices can be enabled or disabled individually. Islamic calendar events (Ashura, Ramadan, the last 10 nights, Eid, Arafah, Dhu al-Hijjah, Tashreeq, and holy-month starts) also have independent notification toggles and are enabled by default.

The new Hijri month reminder appears after 3 am on the first day of a Hijri month, at most once per month. It offers **Yes** (acknowledge), **No, update now** (open the Hijri offset editor), and **Don't remind me** (turn future reminders off; the setting can be re-enabled later).

Custom daily times and fixed Iqama entries accept 24-hour `HH:mm` values or the adjacent time picker. The picker supports 12- and 24-hour display and always rests on one of five aligned rows (two above, the selected row, two below); the selected hour/minute is centred exactly, including after trackpad, touch, wheel, or keyboard input.

## Calendar highlights

Open **Calendar highlights** in settings to control each category, weekday, and colour. Categories are independent:

- Special Islamic days: Tasu'a (9 Muharram), Ashura (10 Muharram), the month of Ramadan, the last 10 nights (20–30 Ramadan), potential Eid on 30 Ramadan, Eid al-Fitr (1 Shawwal), the first day of the four holy months (each has its own toggle and colour, labelled **First of Muharram (Holy Month)**, **First of Rajab (Holy Month)**, and so on), the first 10 days of Dhu al-Hijjah, Arafah (9 Dhu al-Hijjah), Eid al-Adha (10 Dhu al-Hijjah), and the days of Tashreeq (11–13 Dhu al-Hijjah).
- Jumu'ah on Fridays.
- Weekly fasting on Mondays and Thursdays.
- Monthly fasting on 13–15 (Ayyam al-Bid).
- Any individual weekdays, each with its own colour.

Ashura, Arafah, and Eid use a stronger tint than the optional and period highlights. On 30 Ramadan the cell splits between the last-10-nights colour and the potential-Eid colour. The legend lists the categories and every special event in the displayed month. Each legend item is a toggle button: click it to hide or show that highlight, and the change is saved to the same settings used by the highlights editor. The calendar keeps a fixed six-week grid footprint while a month loads, so the modal and its controls do not collapse or jump. The selected-day heading shows the date on the left and any matching Islamic event name on the right in bold. Today is resolved from the saved location's date, and calendar time rows omit the provider's trailing timezone suffix such as `(EET)`.

## Calendar shortcuts

- **T** or **D**: jump to today's date.
- **N** or **P**: jump to the next or previous special event.
- **Shift + Right** or **Shift + L**: next month.
- **Shift + Left** or **Shift + H**: previous month.
- **S**: switch between Hijri and Gregorian month styles.
- **Arrow keys** or **H/J/K/L**: move between days in the calendar.

A disclaimer notes that future Hijri dates are estimates and may need an offset adjustment.

## Prayer and Hijri calculations

Prayer times and calendar dates are provided by the [AlAdhan API](https://aladhan.com/prayer-times-api), using the selected calculation method and saved coordinates. Islamic midnight is calculated as the midpoint between Maghrib and the next Fajr; Last Third is two-thirds of the way through the same night. Both are derived locally and have no Iqama. Hijri rollover compares Maghrib with the saved location's local clock and requests the corresponding location-local Gregorian date, so it remains correct when the device timezone differs from the prayer location. For offsets and post-Maghrib rollover, the plugin requests the service conversion for the shifted Gregorian day using the lightweight `gToH` endpoint, preserving its actual Hijri month lengths; if that endpoint fails it falls back to the full timings response. The calendar uses the matching `gToHCalendar` endpoint when it needs only Hijri labels for shifted Gregorian months, and likewise falls back to the full calendar response. The calendar always uses civil midnight for its labels, even when the daily schedule rolls over after Maghrib. Future Hijri dates are estimates and may differ from local moon sightings; adjust the Hijri offset to match your local authority.

Sunset is represented by Maghrib in the prayer schedule; there is no separate Sunset Iqama because Maghrib is the sunset prayer.

On Friday, the schedule keeps Dhuhr and adds an orange **Jumu'ah** row showing the Khutbah start time and the Jumu'ah Iqama in brackets. Enable or disable Jumu'ah support in the Iqama settings; it is only shown on Fridays. Both times can be fixed or offset from Dhuhr, and either can be offset from the other. A reference cycle resolves to a dash instead of looping.

## Development checks

Run **npm test** to execute the unit test suite. Run **npm run build** to type-check the full TypeScript project and create a minified main.js bundle. Run **npm run dev** to rebuild with inline sourcemaps while editing. Run **npm run lint:obsidian** to check the source against the official Obsidian plugin guidelines; the repository currently reports zero errors and zero warnings.

The tests cover clock math, rollover and location timezones, daylight-saving instant conversion, Gregorian date shifting, calendar month lengths and boundaries, fasting markers, Islamic highlights, Jumu'ah resolution and reference cycles, new-month reminder policy, Iqama rules, custom times, midnight and Last Third calculations, IP-location payload parsing, time-picker row geometry, coordinates, debounced settings persistence and serialization, cached-schedule validation, and calendar cache eviction and request deduplication.

## Data and privacy

Settings, coordinates, the last successful schedule, and notification deduplication history are stored in Obsidian plugin data. The plugin sends requests to:

- `api.aladhan.com` for prayer times and calendar data.
- `ipwho.is` and `ipapi.co` for approximate IP-based location detection when no location is saved or when you run **Detect current location by IP**.
- `geocoding-api.open-meteo.com` for location search when the user searches for a place.

The plugin does not use client-side telemetry. Requests include location coordinates when fetching schedules or calendar data.

## Compatibility

The plugin supports Obsidian desktop and mobile. Runtime networking uses Obsidian's `requestUrl()` API; plugin runtime code does not use Node.js or Electron APIs. Calendar styles adapt to narrow screens. See [the architecture notes](docs/architecture.md) for implementation details.

## Install for development

Copy this folder to the Obsidian plugin folder `.obsidian/plugins/salah-hijri-times`, run **npm install** and **npm run build**, then enable the plugin in Obsidian. Run **npm run dev** to rebuild while editing. Obsidian loads the generated main.js file.

## License

This plugin is distributed under the MIT License. See [LICENSE](LICENSE).

## Source modules

- `main.ts`: Obsidian lifecycle, commands, notifications, status bar, settings, schedule modal, debounced persistence, and cached startup schedule.
- `src/calendar.ts`: Hijri/Gregorian calendar, API loading, stable six-week grid, month/event/day keyboard navigation, highlights, and selected-day prayer times.
- `src/calendar-cache.ts`: bounded month caches, in-flight request deduplication, and shifted-month relabelling.
- `src/calendar-data.ts`: validated calendar records, fasting/Jummah markers, and Islamic midnight/Last Third.
- `src/calendar-highlights-modal.ts`: category, weekday, and colour controls.
- `src/islamic-events.ts`: special-day definitions, highlight computation, event-date navigation, notices, and the default colour palette.
- `src/jumuah.ts`: Khutbah/Jumu'ah time resolution, including reference-cycle handling.
- `src/hijri-reminders.ts`: new-month reminder policy.
- `src/hijri-date.ts`: Hijri rollover policy, location-local clock/date helpers, and DST-aware instant conversion.
- `src/persistence.ts`: coalesced, serialized settings writer.
- `src/schedule-cache.ts`: validation for the persisted startup schedule.
- `src/notification-ledger.ts`: notification deduplication across ticks and reloads.
- `src/schedule-events.ts`: Iqama, Jumu'ah, and custom event construction.
- `src/location.ts` and `src/location-picker.ts`: concurrent IP location detection and debounced place search.
- `src/coordinates.ts`: shared WGS84 coordinate validation and IP-location payload parsing.
- `src/prayer-times.ts`: prayer API loading, lightweight Hijri conversion, date adjustment, and midnight/Last Third calculation.
- `src/status-template.ts`: status bar token rendering.
- `src/calculation-methods.ts`: labeled AlAdhan method IDs.
- `src/ui-icons.ts`: shared Lucide icon helpers for text buttons, headings, and inline labels.
- `src/time.ts`: clock math, timezone-aware next-occurrence resolution, and countdown.
- `src/time-wheel.ts`: time-picker row geometry and alignment helpers.
- `src/types.ts`: shared data types, including the cached schedule.
- `tests/plugin.test.ts`: Node test-runner coverage for platform-independent business logic.
- `docs/architecture.md`: lifecycle, data flow, cross-platform choices, and release notes.
