import type { Schedule, Settings, TimelineEvent } from "./types";
import { formatTime, parseTime } from "./time";
import { resolveJumuahTimes } from "./jumuah";

/**
 * Convert a calculated schedule and saved rules into timeline events.
 * Maghrib is the sunset prayer and is the only evening prayer/Iqama entry.
 */
export function buildConfiguredEvents(schedule: Schedule, settings: Settings): TimelineEvent[] {
  // On Friday Dhuhr remains visible; Jumu'ah adds separate Khutbah and Iqama
  // entries so the timeline, status bar, and notifications include both.
  const jumuah = settings.jumuah?.enabled && schedule.weekday === 5
    ? resolveJumuahTimes(settings.jumuah, schedule.prayers)
    : null;
  const events: TimelineEvent[] = schedule.prayers.map(prayer => ({
    ...prayer,
    name: prayer.name === "Tahajjud" ? "Last Third" : prayer.name,
    kind: "prayer",
  }));
  if (jumuah?.khutbah) events.push({ name: "Khutbah", time: jumuah.khutbah, kind: "prayer" });
  if (jumuah?.iqama) events.push({ name: "Jumu'ah Iqama", time: jumuah.iqama, kind: "iqama" });

  for (const [name, rule] of Object.entries(settings.iqama)) {
    if (name === "Sunset" || rule.mode === "disabled") continue;
    const baseName = rule.mode === "offset" && name === "Tahajjud" && rule.from === "Fajr"
      ? "Fajr"
      : name;
    const base = schedule.prayers.find(prayer => prayer.name === baseName);
    let time = "";
    if (rule.mode === "fixed") {
      time = rule.time;
    } else if (rule.mode === "offset" && base) {
      // Skip an unparseable provider time instead of anchoring the Iqama to midnight.
      const baseMinutes = parseTime(base.time);
      if (baseMinutes !== null) time = formatTime(baseMinutes + rule.minutes);
    }
    if (time) events.push({ name: name === "Sunrise" ? "Duha prayer" : name === "Tahajjud" ? "Tahajjud Qiyam" : `${name} Iqama`, time, kind: "iqama" });
  }

  for (const custom of settings.customTimes || []) {
    if (custom.name.trim() && parseTime(custom.time) !== null) events.push({ name: custom.name.trim(), time: custom.time, kind: "custom" });
  }
  return events;
}
