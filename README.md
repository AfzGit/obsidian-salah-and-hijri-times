# Salah and Hijri Times

بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ

A small Obsidian plugin that keeps your prayer times, Iqama times, and Hijri date right in front of you — in the status bar at the bottom of the window, in a daily schedule, and in a calendar. No account needed.

<img width="603" height="391" alt="2026-10-27_18-55" src="https://github.com/user-attachments/assets/c9182329-ef16-47f1-93c2-1f72fb4b97e1" />

## Gallery

| Calendar View                                                                                                                        | Commands                                                                                                                          |
|--------------------------------------------------------------------------------------------------------------------------------------|-----------------------------------------------------------------------------------------------------------------------------------|
| <img width="374" alt="Calendar View" src="https://github.com/user-attachments/assets/2eee42ca-c32b-4c35-aca2-c2f5a7960d53" />        | <img width="373" alt="Commands" src="https://github.com/user-attachments/assets/61511289-a262-4530-b568-18290cb257e6" />          |
| Notifications                                                                                                                        | Iqama Support                                                                                                                     |
| <img width="332" alt="Notifications" src="https://github.com/user-attachments/assets/5aa5d6a2-d1f6-4b21-bd83-0a982f6e4ddc" />        | <img width="378" alt="Iqama Support" src="https://github.com/user-attachments/assets/9d515dea-34e6-41ec-afe8-e480d08b0497" />     |
| Customize Status Bar                                                                                                                 | Countdown Support                                                                                                                 |
| <img width="323" alt="Customize Status Bar" src="https://github.com/user-attachments/assets/2f6a28ca-f038-4402-b7d4-2ab839824803" /> | <img width="335" alt="Countdown Support" src="https://github.com/user-attachments/assets/b5d13703-072b-449f-9cda-bc689a2366d7" /> |

## What it Does

- **Shows what's next.** The status bar shows the next prayer, Iqama, or time of your own, a live countdown to it, and the Hijri date. Right-click it for quick actions.
- **Opens today's schedule.** Prayer times and Iqama times side by side, with Islamic midnight, the Last Third of the night, the Hijri date, and your saved place. On Fridays it also shows Jumu'ah and the Khutbah time.
- **Has a calendar.** Browse by Hijri month or ordinary month, colour in the days that matter to you — Jumu'ah, fasting days, special Islamic days — and click any day to see its times.
- **Reminds you.** A notice when a prayer, Iqama, or custom time arrives (or shortly before), notices for special Islamic days (on the day for single-day events and on the first day for periods), and a once-a-month nudge to check the Hijri date against the sighting of the moon.
- **Leaves you in charge.** Your place, prayer calculation, Iqama rules, calendar colours, countdown colours, and notices are all yours to set.

## Getting Started

1. Enable the plugin in Obsidian.
2. On first launch it takes a rough guess at where you are. Check it in settings — if it is wrong, search for a place or type the coordinates in yourself.
3. Look at the bottom of the window. Your next prayer and countdown are there. Click it to see the full schedule for today.

Settings are split into tabs: **Location**, **Prayer times**, **Calendar**, **Iqama and times**, **Status bar**, **Notifications**, and **Other**.

## Commands

- **Set manual location** — search for a place and use it.
- **Detect current location by IP** — take a rough guess at where you are.
- **Refresh all prayer and Hijri times now** — fetch a fresh schedule straight away.
- **Set Hijri offset** — move the Hijri date forward or back a day or two to match your local sighting.
- **Update Iqama times** — set all the Iqama rules, including Jumu'ah and Khutbah, in one place.
- **Display prayer times** — open today's schedule.
- **Open Calendar** — browse the calendar and see any day's times.
- **Toggle status bar visibility** — show or hide the countdown at the bottom of the window.

## Good to Know

- Future Hijri dates are worked out in advance, so they are estimates. If your local moon sighting differs, use **Set Hijri offset** to match it.
- The IP guess at your location is only rough — it can point at your internet provider or VPN instead of you. Set your location by name when it matters.
- Times follow the place you save, not necessarily the clock on your device. That keeps them right even if the two are in different parts of the world.
- If you reopen Obsidian, the last schedule you saw comes back straight away while a fresh one loads. If the connection fails, it retries on its own and tells you once, not over and over.
- It works on desktop and on mobile. There is no tracking. It talks to the prayer-time service for times, and to location services on first launch or when you ask it to find a place.
- On Friday, Dhuhr stays in the schedule and the orange Jumu'ah row shows the Khutbah start and the Jumu'ah Iqama.

## The Fine Print

This page is the short version. If you want the rest — how the status bar text works, every calendar highlight and shortcut, exactly how midnight, the Last Third, and the Hijri rollover are worked out, what data is sent where, and how the code is put together — it is all written down:

- [Details](docs/details.md) — settings, templates, shortcuts, calculations, privacy, and the source files.
- [Architecture notes](docs/architecture.md) — how the plugin works under the hood, and how it is released.

## For Developers

```
npm install
npm run verify          # check repository invariants
npm run lint:obsidian   # check against Obsidian plugin guidelines
npm run build           # check everything compiles, then build main.js
npm test                # run the tests
npm run dev             # rebuild automatically while you edit
```

Requires Node.js 20.19+, 22.13+, or 24+ for the development tools. To use a development copy, put this folder in `.obsidian/plugins/salah-hijri-times` in your vault, build it, and enable it in Obsidian. Obsidian loads the generated `main.js`.

## License

MIT. See [LICENSE](LICENSE).
