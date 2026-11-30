import { DropdownComponent, Modal, Setting, requestUrl } from "obsidian";
import type { App } from "obsidian";
import { formatTime } from "./time";
import { shiftGregorianDate } from "./hijri-date";
import type { Settings } from "./types";
import { calculateLastThird, calculateMidnight, mapCalendarDates } from "./calendar-data";
import type { CalendarApiDate, CalendarEntry } from "./calendar-data";
import {
  HIJRI_MONTH_NAMES,
  highlightColor,
  highlightsForDay,
  isSpecialHighlightEnabled,
  specialDaysForDay,
} from "./islamic-events";
import type { CalendarHighlight } from "./islamic-events";
import { resolveJumuahTimes } from "./jumuah";

type CalendarMode = "hijri" | "gregorian";
type CalendarResponse = { code: number; data: CalendarApiDate[] };

const GREGORIAN_MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const responseCache = new Map<string, CalendarEntry[]>();

/** Compare API Gregorian dates by numeric components so padded/unpadded DD-MM-YYYY forms match. */
function sameCalendarDate(left: string, right: string): boolean {
  const parse = (value: string) => {
    const match = /^(\d{1,2})-(\d{1,2})-(\d{4})$/.exec(value);
    return match ? `${Number(match[3])}-${Number(match[2])}-${Number(match[1])}` : value;
  };
  return parse(left) === parse(right);
}

/** Format API time values consistently with the user's time-format preference. */
function displayTime(value: string, use24Hour: boolean): string {
  const match = /^(\d{1,2}):(\d{2})/.exec(value);
  if (!match) return value;
  const minutes = Number(match[1]) * 60 + Number(match[2]);
  if (use24Hour) return formatTime(minutes);
  const hour = Math.floor(minutes / 60);
  return `${hour % 12 || 12}:${String(minutes % 60).padStart(2, "0")} ${hour >= 12 ? "pm" : "am"}`;
}

/**
 * Calendar modal with both Hijri-month and Gregorian-month navigation.
 *
 * Calendar labels always use civil midnight: the daily schedule's optional
 * Maghrib rollover never shifts a grid date. The API supplies the authoritative
 * Hijri month length; the configured offset is applied to those labels.
 */
export class PrayerCalendarModal extends Modal {
  private mode: CalendarMode = "gregorian";
  private currentHijriYear = 0;
  private currentHijriMonth = 1;
  private year: number;
  private month: number;
  private loadSequence = 0;

  constructor(app: App, private readonly settings: Settings, currentHijriDate?: string) {
    super(app);
    const today = new Date();
    this.year = today.getFullYear();
    this.month = today.getMonth() + 1;
    this.mode = settings.calendarMonthStyle || "hijri";
    // The daily schedule's Hijri date may already have rolled over after
    // Maghrib. The calendar is midnight-only, so only seed from it in midnight
    // mode; otherwise it resolves the month from its own civil-day labels.
    this.seedHijriMonth(settings.hijriRollover === "midnight" ? currentHijriDate : undefined);
    if (this.mode === "gregorian") {
      this.year = today.getFullYear();
      this.month = today.getMonth() + 1;
    }
  }

  /** Open the calendar and only fetch a conversion when no daily schedule exists yet. */
  async onOpen() {
    this.modalEl.addClass("salah-calendar-modal");
    if (!this.currentHijriYear) {
      // Sunset rollover means the daily schedule's month may already be rolled
      // over, so the civil-midnight month needs a request. Show a hint instead
      // of an empty modal while it resolves.
      this.contentEl.empty();
      this.contentEl.createEl("p", { cls: "salah-calendar-loading", text: "Loading calendar…" });
      await this.findCurrentHijriMonth();
    }
    if (this.modalEl.isConnected) void this.render();
  }

  /** Seed the current Hijri month from the already loaded daily schedule. */
  private seedHijriMonth(numericDate?: string) {
    const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(numericDate || "");
    if (!match) return;
    const month = Number(match[2]);
    const year = Number(match[3]);
    if (month < 1 || month > 12 || year < 1) return;
    this.currentHijriMonth = month;
    this.currentHijriYear = year;
    this.month = month;
    this.year = year;
  }

  /** Look up the current Hijri month only for an early command invocation. */
  private async findCurrentHijriMonth() {
    const requestedMode = this.mode;
    const today = new Date();
    this.mode = "gregorian";
    this.year = today.getFullYear();
    this.month = today.getMonth() + 1;
    try {
      const entries = await this.loadMonth();
      const todayEntry = entries.find(entry => this.isToday(entry.gregorian));
      if (todayEntry) {
        this.currentHijriYear = todayEntry.hijriYear;
        this.currentHijriMonth = todayEntry.hijriMonth;
      }
    } catch (error) {
      console.warn("Salah calendar could not determine the current Hijri month.", error);
    }
    // Restore the user's preferred initial view even if the lookup fails or omits today.
    this.mode = requestedMode;
    if (requestedMode === "hijri" && this.currentHijriYear) {
      this.year = this.currentHijriYear;
      this.month = this.currentHijriMonth;
    } else {
      this.year = today.getFullYear();
      this.month = today.getMonth() + 1;
    }
  }

  /** Change month style while returning the view to the current month in that style. */
  private async selectMode(value: string) {
    this.mode = value as CalendarMode;
    if (this.mode === "gregorian") {
      const today = new Date();
      this.year = today.getFullYear();
      this.month = today.getMonth() + 1;
    } else if (!this.currentHijriYear) {
      await this.findCurrentHijriMonth();
    } else {
      this.year = this.currentHijriYear;
      this.month = this.currentHijriMonth;
    }
    if (this.modalEl.isConnected) void this.render();
  }

  /** Rebuild the modal controls and draw the selected API month. */
  private async render() {
    const sequence = ++this.loadSequence;
    this.contentEl.empty();
    const controls = this.contentEl.createDiv({ cls: "salah-calendar-controls" });
    new Setting(controls).setName("Calendar month style").addDropdown(dropdown => dropdown
      .addOption("hijri", "Hijri months")
      .addOption("gregorian", "Gregorian months")
      .setValue(this.mode)
      .onChange(value => void this.selectMode(value)));

    // [previous] [month dropdown] [next], aligned to the right. Options span
    // twelve months either way and re-centre after each jump, so the current
    // month is always "0".
    const navigation = controls.createDiv({ cls: "salah-calendar-navigation" });
    const previous = navigation.createEl("button", { text: "‹", attr: { "aria-label": "Previous month" } });
    const monthSelect = new DropdownComponent(navigation);
    monthSelect.selectEl.addClass("salah-calendar-month-select");
    for (let amount = -12; amount <= 12; amount++) {
      const target = this.targetMonth(amount);
      monthSelect.addOption(String(amount), this.monthLabel(target.year, target.month));
    }
    monthSelect.setValue("0").onChange(value => {
      const amount = Number(value);
      if (!Number.isInteger(amount)) return;
      this.shiftMonth(amount);
      void this.render();
    });
    const next = navigation.createEl("button", { text: "›", attr: { "aria-label": "Next month" } });
    previous.addEventListener("click", () => { this.shiftMonth(-1); void this.render(); });
    next.addEventListener("click", () => { this.shiftMonth(1); void this.render(); });

    const legend = this.contentEl.createDiv({ cls: "salah-calendar-legend" });
    this.renderLegend(legend);
    const grid = this.contentEl.createDiv({ cls: "salah-calendar-grid" });
    for (const day of WEEKDAYS) grid.createDiv({ cls: "salah-calendar-weekday", text: day });
    const detail = this.contentEl.createDiv({ cls: "salah-calendar-detail", text: "Select a day to view its prayer times." });
    this.contentEl.createEl("p", {
      cls: "salah-calendar-disclaimer",
      text: "Hijri dates, especially months beyond the current one, are estimates and may differ from local moon sightings. Adjust the Hijri offset in settings to match your local authority.",
    });

    try {
      const entries = await this.loadMonth();
      // Ignore a slow response after the user navigates to another month or closes the modal.
      if (sequence !== this.loadSequence || !this.contentEl.isConnected) return;
      if (!entries.length) throw new Error("No calendar dates were returned.");
      this.renderLegend(legend, entries);
      this.renderDays(grid, entries, detail);
    } catch (error) {
      if (sequence !== this.loadSequence || !this.contentEl.isConnected) return;
      detail.setText(error instanceof Error ? error.message : "Unable to load this calendar month.");
      console.warn("Salah calendar could not be loaded.", error);
    }
  }

  /** Resolve a month relative to the displayed one, wrapping the year. */
  private targetMonth(amount: number): { year: number; month: number } {
    if (this.mode === "gregorian") {
      const date = new Date(this.year, this.month - 1 + amount, 1);
      return { year: date.getFullYear(), month: date.getMonth() + 1 };
    }
    const absolute = this.year * 12 + (this.month - 1) + amount;
    return { year: Math.floor(absolute / 12), month: modulo(absolute, 12) + 1 };
  }

  /** Move one calendar month, wrapping the year as required. */
  private shiftMonth(amount: number) {
    const target = this.targetMonth(amount);
    this.year = target.year;
    this.month = target.month;
  }

  private monthLabel(year: number, month: number): string {
    if (this.mode === "hijri") return `${HIJRI_MONTH_NAMES[month - 1]} ${year} AH`;
    return `${GREGORIAN_MONTHS[month - 1]} ${year}`;
  }

  /**
   * Draw the legend for enabled categories, then append the special days that
   * actually occur in the currently displayed month.
   */
  private renderLegend(legend: HTMLElement, entries?: CalendarEntry[]) {
    const highlights = this.settings.calendarHighlights;
    legend.empty();
    const add = (text: string, color: string): void => {
      const item = legend.createSpan({ cls: "salah-calendar-legend-item", text });
      item.style.setProperty("--salah-legend-color", color);
    };
    if (highlights.monthly) add("13–15: monthly fast", highlightColor(highlights, "monthly"));
    if (highlights.weekly) add("Mon / Thu: weekly fast", highlightColor(highlights, "weekly"));
    if (highlights.jummah) add("Friday: Jumu'ah", highlightColor(highlights, "jummah"));
    if (!entries || !highlights.special) return;

    const seen = new Set<string>();
    for (const entry of entries) {
      for (const definition of specialDaysForDay(entry.hijriDay, entry.hijriMonth)) {
        if (!isSpecialHighlightEnabled(highlights, definition.id)) continue;
        const key = definition.id + "|" + definition.name;
        if (seen.has(key)) continue;
        seen.add(key);
        add(
          `${definition.name} · ${entry.hijriDay} ${HIJRI_MONTH_NAMES[entry.hijriMonth - 1]}`,
          highlightColor(highlights, definition.id),
        );
      }
    }
  }

  /** Load a month and apply the configured Hijri offset without relying on API adjustment. */
  private async loadMonth(): Promise<CalendarEntry[]> {
    if (!this.settings.coordinates) throw new Error("Set a location in plugin settings to view the calendar.");

    const offset = this.settings.hijriOffset || 0;

    if (this.mode === "hijri") {
      // The selected month/year are a Hijri month. With an offset, the Gregorian
      // days that should display that month are the provider's target Hijri dates
      // shifted backward by the configured number of days.
      const targetEntries = await this.fetchCalendarMonth("hijriCalendar", this.year, this.month);
      if (!offset) return targetEntries;

      const shiftedMonths = new Map<string, CalendarEntry[]>();
      const shiftedDates = targetEntries.map(target => ({
        target,
        date: shiftGregorianDate(target.api.date.gregorian.date, -offset),
      }));

      const needed = new Set<string>();
      for (const item of shiftedDates) {
        const match = /^(\d{1,2})-(\d{1,2})-(\d{4})$/.exec(item.date);
        if (match) needed.add(`${Number(match[3])}-${Number(match[2])}`);
      }
      for (const key of needed) {
        const [year, month] = key.split("-").map(Number);
        shiftedMonths.set(key, await this.fetchCalendarMonth("calendar", year, month));
      }

      return shiftedDates.map(({ target, date }) => {
        const match = /^(\d{1,2})-(\d{1,2})-(\d{4})$/.exec(date);
        if (!match) return target;
        const key = `${Number(match[3])}-${Number(match[2])}`;
        const shiftedEntry = shiftedMonths.get(key)?.find(candidate => sameCalendarDate(candidate.api.date.gregorian.date, date));
        if (!shiftedEntry) return target;

        // Keep the prayer times/Gregorian date of the actual displayed day while
        // assigning the target Hijri label for the selected month.
        return {
          ...shiftedEntry,
          hijriDay: target.hijriDay,
          hijriMonth: target.hijriMonth,
          hijriYear: target.hijriYear,
        };
      });
    }

    // Gregorian view: keep each day's prayer times, but resolve its Hijri label
    // from the Gregorian day after applying the configured offset.
    const baseEntries = await this.fetchCalendarMonth("calendar", this.year, this.month);
    if (!offset) return baseEntries;

    const shiftedMonths = new Map<string, CalendarEntry[]>();
    const needed = new Set<string>();
    for (const entry of baseEntries) {
      const shifted = shiftGregorianDate(entry.api.date.gregorian.date, offset);
      const match = /^(\d{1,2})-(\d{1,2})-(\d{4})$/.exec(shifted);
      if (match) needed.add(`${Number(match[3])}-${Number(match[2])}`);
    }
    for (const key of needed) {
      const [year, month] = key.split("-").map(Number);
      shiftedMonths.set(key, await this.fetchCalendarMonth("calendar", year, month));
    }

    return baseEntries.map(entry => {
      const shifted = shiftGregorianDate(entry.api.date.gregorian.date, offset);
      const match = /^(\d{1,2})-(\d{1,2})-(\d{4})$/.exec(shifted);
      if (!match) return entry;
      const key = `${Number(match[3])}-${Number(match[2])}`;
      const shiftedEntry = shiftedMonths.get(key)?.find(candidate => sameCalendarDate(candidate.api.date.gregorian.date, shifted));
      if (!shiftedEntry) return entry;
      return {
        ...entry,
        hijriDay: shiftedEntry.hijriDay,
        hijriMonth: shiftedEntry.hijriMonth,
        hijriYear: shiftedEntry.hijriYear,
      };
    });
  }

  /** Fetch/cache one provider calendar month with no Hijri adjustment. */
  private async fetchCalendarMonth(endpoint: string, year: number, month: number): Promise<CalendarEntry[]> {
    const query = new URLSearchParams({
      latitude: String(this.settings.coordinates?.latitude),
      longitude: String(this.settings.coordinates?.longitude),
      method: String(this.settings.calculationMethod),
      adjustment: "0",
    });
    const key = `${endpoint}/${year}/${month}?${query}`;
    const cached = responseCache.get(key);
    if (cached) return cached;

    const response = await requestUrl({
      url: `https://api.aladhan.com/v1/${endpoint}/${year}/${month}?${query}`,
      method: "GET",
      headers: { Accept: "application/json" },
    });
    if (response.status < 200 || response.status >= 300) throw new Error(`Calendar service HTTP ${response.status}.`);
    const payload = response.json as CalendarResponse;
    if (payload.code !== 200 || !Array.isArray(payload.data)) throw new Error("The calendar service returned invalid data.");

    const entries = mapCalendarDates(payload.data);
    responseCache.set(key, entries);
    if (responseCache.size > 24) responseCache.delete(responseCache.keys().next().value as string);
    return entries;
  }

  /** Draw a Monday-first grid with independent highlight categories. */
  private renderDays(grid: HTMLElement, entries: CalendarEntry[], detail: HTMLElement) {
    const firstDay = entries[0].gregorian.getDay();
    const mondayFirstOffset = (firstDay + 6) % 7;
    for (let index = 0; index < mondayFirstOffset; index++) grid.createDiv({ cls: "salah-calendar-empty" });

    for (const entry of entries) {
      const highlights = highlightsForDay(
        { hijriDay: entry.hijriDay, hijriMonth: entry.hijriMonth, weekday: entry.gregorian.getDay() },
        this.settings.calendarHighlights,
      );
      const highlightLabel = highlights.length ? "; " + highlights.map(item => item.label).join(", ") : "";
      const cell = grid.createEl("button", {
        cls: "salah-calendar-day",
        attr: { "aria-label": `${entry.api.date.gregorian.weekday.en}, ${entry.api.date.gregorian.date}; Hijri ${entry.hijriDay} ${HIJRI_MONTH_NAMES[entry.hijriMonth - 1]} ${entry.hijriYear}${highlightLabel}` },
      });
      cell.createSpan({ cls: "salah-calendar-gregorian", text: String(entry.gregorian.getDate()) });
      cell.createSpan({ cls: "salah-calendar-hijri", text: String(entry.hijriDay) });
      this.applyHighlights(cell, highlights);
      if (this.isToday(entry.gregorian)) {
        cell.addClass("salah-calendar-today");
        cell.setAttr("aria-current", "date");
      }
      cell.addEventListener("click", () => {
        grid.querySelectorAll(".salah-calendar-day.is-selected").forEach(selected => selected.removeClass("is-selected"));
        cell.addClass("is-selected");
        this.renderDetails(entry, detail);
      });
    }
  }

  /** Apply the strongest tint, a split tint for overlapping Eid potential, and marker dots. */
  private applyHighlights(cell: HTMLElement, highlights: CalendarHighlight[]): void {
    if (!highlights.length) return;
    const primary = highlights[0];
    cell.addClass("salah-calendar-highlight");
    cell.addClass("salah-calendar-highlight-" + Math.min(4, primary.priority));
    cell.style.setProperty("--salah-highlight-color", primary.color);
    cell.setAttr("title", highlights.map(item => item.label).join(" · "));

    if (highlights.some(item => item.id === "last-ten") && highlights.some(item => item.id === "eid-fitr-potential")) {
      cell.addClass("salah-calendar-split");
      cell.style.setProperty("--salah-highlight-a", highlightColor(this.settings.calendarHighlights, "last-ten"));
      cell.style.setProperty("--salah-highlight-b", highlightColor(this.settings.calendarHighlights, "eid-fitr-potential"));
    }

    const markers = cell.createSpan({ cls: "salah-calendar-markers" });
    for (const highlight of highlights.slice(0, 4)) {
      const dot = markers.createSpan({ cls: "salah-calendar-marker" });
      dot.style.backgroundColor = highlight.color;
      dot.setAttr("title", highlight.label);
    }
  }

  /** Compare local calendar components so device timezone changes do not shift today. */
  private isToday(date: Date): boolean {
    const today = new Date();
    return date.getFullYear() === today.getFullYear() && date.getMonth() === today.getMonth() && date.getDate() === today.getDate();
  }

  /** Apply the same per-prayer offsets used by the daily schedule to calendar details. */
  private adjustedPrayerTime(name: string, value: string): string {
    const match = /^(\d{1,2}):(\d{2})(.*)$/.exec(value);
    if (!match) return value;
    const base = Number(match[1]) * 60 + Number(match[2]);
    if (!Number.isInteger(base) || base < 0 || base >= 1440) return value;
    const offset = this.settings.prayerTimeOffsets?.[name] || 0;
    return formatTime(base + offset) + match[3];
  }

  /** Show the selected day prayer times with the same label colors as the schedule modal. */
  private renderDetails(entry: CalendarEntry, detail: HTMLElement) {
    detail.empty();
    detail.createEl("h3", { text: `${entry.api.date.gregorian.weekday.en}, ${entry.api.date.gregorian.date} · ${entry.hijriDay} ${HIJRI_MONTH_NAMES[entry.hijriMonth - 1]} ${entry.hijriYear}` });
    const rows = detail.createDiv({ cls: "salah-calendar-times" });
    const adjusted = new Map<string, string>();
    for (const name of ["Fajr", "Sunrise", "Dhuhr", "Asr", "Maghrib", "Isha"]) {
      const time = entry.api.timings[name];
      if (time) adjusted.set(name, this.adjustedPrayerTime(name, time));
    }
    // Jumu'ah replaces Dhuhr only on Friday, and only when the user enabled it.
    const jumuah = entry.gregorian.getDay() === 5 && this.settings.jumuah.enabled
      ? resolveJumuahTimes(this.settings.jumuah, Array.from(adjusted, ([name, time]) => ({ name, time })))
      : null;
    const usesJumuah = Boolean(jumuah && (jumuah.khutbah || jumuah.iqama));

    for (const [name, value] of adjusted) {
      const row = rows.createDiv({ cls: "salah-calendar-time-row" });
      if (name === "Dhuhr" && usesJumuah && jumuah) {
        row.addClass("salah-schedule-friday");
        row.createSpan({ cls: "salah-prayer-dhuhr", text: "Jumu'ah" });
        const khutbah = jumuah.khutbah ? displayTime(jumuah.khutbah, this.settings.use24HourTime) : "—";
        const iqama = jumuah.iqama ? displayTime(jumuah.iqama, this.settings.use24HourTime) : "—";
        row.createSpan({ text: `${khutbah} [${iqama}]` });
        continue;
      }
      row.createSpan({ cls: `salah-prayer-${name.toLowerCase()}`, text: name });
      row.createSpan({ text: displayTime(value, this.settings.use24HourTime) });
    }

    const maghrib = adjusted.get("Maghrib");
    const fajr = adjusted.get("Fajr");
    if (!maghrib || !fajr) return;
    const midnight = calculateMidnight(maghrib, fajr);
    const lastThird = calculateLastThird(maghrib, fajr);
    if (midnight) {
      const row = rows.createDiv({ cls: "salah-calendar-time-row" });
      row.createSpan({ text: "Midnight" });
      row.createSpan({ text: displayTime(midnight, this.settings.use24HourTime) });
    }
    if (!lastThird) return;
    const row = rows.createDiv({ cls: "salah-calendar-time-row" });
    row.createSpan({ text: "Last Third" });
    row.createSpan({ text: displayTime(lastThird, this.settings.use24HourTime) });
  }
}

/** Positive modulo so negative month arithmetic wraps into 0–11. */
function modulo(value: number, divisor: number): number {
  return (value % divisor + divisor) % divisor;
}
