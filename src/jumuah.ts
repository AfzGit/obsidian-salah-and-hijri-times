import { formatTime } from "./time";
import type { JumuahRule, JumuahSettings } from "./types";

export type JumuahTimeKey = "khutbah" | "iqama";

export interface JumuahTimes {
  khutbah: string | null;
  iqama: string | null;
}

/** Read a clock value, tolerating trailing timezone annotations such as " (IST)". */
function minutesOf(value: string | null | undefined): number | null {
  if (!value) return null;
  const match = /^(\d{1,2}):(\d{2})/.exec(value);
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  return hour < 24 && minute < 60 ? hour * 60 + minute : null;
}

function resolveRule(
  key: JumuahTimeKey,
  settings: JumuahSettings,
  prayers: Array<{ name: string; time: string }>,
  visited: Set<JumuahTimeKey>,
): string | null {
  if (!settings.enabled || visited.has(key)) return null;
  const rule = key === "khutbah" ? settings.khutbah : settings.iqama;
  if (rule.mode === "disabled") return null;
  if (rule.mode === "fixed") {
    const minutes = minutesOf(rule.time);
    return minutes === null ? null : formatTime(minutes);
  }

  const nextVisited = new Set(visited);
  nextVisited.add(key);
  let base: string | null;
  if (rule.from === "Dhuhr") {
    const dhuhr = prayers.find(prayer => prayer.name === "Dhuhr");
    const minutes = minutesOf(dhuhr?.time);
    base = minutes === null ? null : formatTime(minutes);
  } else {
    base = resolveRule(rule.from === "Khutbah" ? "khutbah" : "iqama", settings, prayers, nextVisited);
  }

  const baseMinutes = minutesOf(base);
  return baseMinutes === null ? null : formatTime(baseMinutes + rule.minutes);
}

/**
 * Resolve Khutbah and Jumu'ah Iqama for one day.
 *
 * The two rules may refer to each other. A reference cycle (for example both
 * sides offset from the other) resolves to `null` instead of recursing forever;
 * the schedule then shows a dash for the missing time.
 */
export function resolveJumuahTimes(
  settings: JumuahSettings,
  prayers: Array<{ name: string; time: string }>,
): JumuahTimes {
  return {
    khutbah: resolveRule("khutbah", settings, prayers, new Set()),
    iqama: resolveRule("iqama", settings, prayers, new Set()),
  };
}

/** UI-only dropdown value for a persisted Jumu'ah rule. */
export function jumuahRuleSelection(rule: JumuahRule): string {
  if (rule.mode !== "offset") return rule.mode;
  return "offset-" + rule.from.toLowerCase();
}

/** Convert a dropdown value back into a persisted rule, preserving minutes/from where possible. */
export function jumuahRuleForSelection(
  selection: string,
  current: JumuahRule,
  defaultFrom: "Dhuhr" | "Khutbah" | "Jumuah",
): JumuahRule {
  const minutes = current.mode === "offset" ? current.minutes : 0;
  if (selection === "fixed") return current.mode === "fixed" ? current : { mode: "fixed", time: "13:00" };
  if (selection.startsWith("offset-")) {
    const target = selection.slice("offset-".length);
    const from = target === "dhuhr" ? "Dhuhr" : target === "khutbah" ? "Khutbah" : target === "jumuah" ? "Jumuah" : defaultFrom;
    return { mode: "offset", minutes, from };
  }
  return { mode: "disabled" };
}

