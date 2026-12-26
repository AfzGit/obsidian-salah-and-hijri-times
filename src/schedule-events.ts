import type { Schedule, Settings, TimelineEvent } from "./types";
import { formatTime, parseTime } from "./time";
import { resolveJumuahTimes } from "./jumuah";

export function prayerDisplayName(prayer: string): string {
  return prayer === "Tahajjud" ? "Last Third" : prayer;
}

export function iqamaEventName(prayer: string): string {
  return prayer === "Sunrise" ? "Duha prayer" : prayer === "Tahajjud" ? "Tahajjud Qiyam" : prayer + " Iqama";
}

export function buildConfiguredEvents(schedule: Schedule, settings: Settings): TimelineEvent[] {
  const jumuah = settings.jumuah?.enabled && schedule.weekday === 5
    ? resolveJumuahTimes(settings.jumuah, schedule.prayers)
    : null;
  const events: TimelineEvent[] = schedule.prayers.map(prayer => ({
    ...prayer,
    name: prayerDisplayName(prayer.name),
    kind: "prayer",
  }));
  if (jumuah?.khutbah) events.push({ name: "Khutbah", time: jumuah.khutbah, kind: "prayer" });
  if (jumuah?.iqama) events.push({ name: "Jumu'ah Iqama", time: jumuah.iqama, kind: "iqama" });
  for (const [name, rule] of Object.entries(settings.iqama)) {
    if (name === "Sunset" || rule.mode === "disabled") continue;
    const baseName = rule.mode === "offset" && name === "Tahajjud" && rule.from === "Fajr" ? "Fajr" : name;
    const base = schedule.prayers.find(prayer => prayer.name === baseName);
    let time = "";
    if (rule.mode === "fixed") {
      if (parseTime(rule.time) !== null) time = rule.time;
    } else if (rule.mode === "offset" && base) {
      const baseMinutes = parseTime(base.time);
      if (baseMinutes !== null) time = formatTime(baseMinutes + rule.minutes);
    }
    if (time) events.push({ name: iqamaEventName(name), time, kind: "iqama" });
  }
  for (const custom of settings.customTimes || []) {
    if (custom.name.trim() && parseTime(custom.time) !== null) events.push({ name: custom.name.trim(), time: custom.time, kind: "custom" });
  }
  return events;
}

export function buildFallbackEvents(settings: Settings): TimelineEvent[] {
  const events: TimelineEvent[] = ["Fajr", "Sunrise", "Dhuhr", "Asr", "Maghrib", "Isha", "Midnight", "Tahajjud"].map(name => ({
    name: prayerDisplayName(name),
    time: "00:00",
    kind: "prayer",
  }));
  for (const [name, rule] of Object.entries(settings.iqama)) {
    if (name === "Sunset" || rule.mode === "disabled") continue;
    const time = rule.mode === "fixed" ? rule.time : "00:00";
    if (rule.mode === "fixed" && parseTime(time) === null) continue;
    events.push({ name: iqamaEventName(name), time, kind: "iqama" });
  }
  if (settings.jumuah?.enabled) {
    for (const key of ["khutbah", "iqama"] as const) {
      const rule = settings.jumuah[key];
      if (rule.mode === "disabled") continue;
      const time = rule.mode === "fixed" ? rule.time : "00:00";
      if (rule.mode === "fixed" && parseTime(time) === null) continue;
      events.push({ name: key === "khutbah" ? "Khutbah" : "Jumu'ah Iqama", time, kind: key === "khutbah" ? "prayer" : "iqama" });
    }
  }
  for (const custom of settings.customTimes || []) {
    const customName = custom.name.trim();
    if (!customName || parseTime(custom.time) === null) continue;
    events.push({ name: customName, time: custom.time, kind: "custom" });
  }
  return events;
}
