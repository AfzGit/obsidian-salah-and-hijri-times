import { DropdownComponent, Modal, Notice, Setting } from "obsidian";
import type { App, Modifier } from "obsidian";
import { formatClock, formatTime } from "./time";
import { locationDateParts, shiftGregorianDate } from "./hijri-date";
import type { Settings } from "./types";
import { calculateLastThird, calculateMidnight, mapCalendarDates, normalizeCalendarDateKey } from "./calendar-data";
import type { CalendarApiDate, CalendarEntry } from "./calendar-data";
import { resolveCalendarView } from "./calendar-fallback";
import type { CalendarMode } from "./calendar-fallback";
import { requestJson } from "./obsidian-http";
import { LruCache, RequestCache, calendarMonthCacheKey, monthKeyFromDateKey, relabelGregorianMonth, relabelHijriMonth } from "./calendar-cache";
import type { HijriLabel } from "./calendar-cache";
import { HIJRI_MONTH_NAMES, findSpecialEventDate, highlightColor, highlightsForDay, isSpecialHighlightEnabled, specialDaysForDay } from "./islamic-events";
import type { CalendarHighlight, HijriDateRef } from "./islamic-events";
import { resolveJumuahTimes } from "./jumuah";
import { addInlineIcon } from "./ui-icons";

type CalendarResponse = { code: number; data: CalendarApiDate[] };
type HijriCalendarResponse = {
  code: number;
  data: Array<{
    gregorian: { date: string };
    hijri: { day: string; month: { number: number }; year: string };
  }>;
};

const GREGORIAN_MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const CALENDAR_CACHE_MONTHS = 48;
const PREFETCH_DELAY_MS = 250;
const responseCache = new RequestCache<string, CalendarEntry[]>(CALENDAR_CACHE_MONTHS);
const hijriLabelCache = new RequestCache<string, Map<string, HijriLabel>>(CALENDAR_CACHE_MONTHS);
const composedMonthCache = new LruCache<string, CalendarEntry[]>(CALENDAR_CACHE_MONTHS);

function parseClockMinutes(value: string): number | null {
  const match = /^(\d{1,2}):(\d{2})/.exec(value);
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  return hour < 24 && minute < 60 ? hour * 60 + minute : null;
}

function displayTime(value: string, use24Hour: boolean): string {
  const minutes = parseClockMinutes(value);
  return minutes === null ? value : formatClock(minutes, use24Hour);
}

function parseHijriComponent(value: unknown, min: number, max: number): number | null {
  const parsed = typeof value === "number" ? value : typeof value === "string" && /^\d+$/.test(value) ? Number(value) : Number.NaN;
  return Number.isSafeInteger(parsed) && parsed >= min && parsed <= max ? parsed : null;
}

export class PrayerCalendarModal extends Modal {
  private mode: CalendarMode = "gregorian";
  private currentHijriYear = 0;
  private currentHijriMonth = 1;
  private year: number;
  private month: number;
  private loadSequence = 0;
  private modeSequence = 0;
  private selectedEntry: CalendarEntry | null = null;
  private entries: CalendarEntry[] = [];
  private legendEl: HTMLElement | null = null;
  private gridEl: HTMLElement | null = null;
  private detailEl: HTMLElement | null = null;
  private prefetchTimer = 0;
  private readonly prefetching = new Set<string>();

  constructor(
    app: App,
    private readonly settings: Settings,
    currentHijriDate?: string,
    private readonly onSettingsChange?: () => void,
    private readonly timeZone?: string,
  ) {
    super(app);
    const today = this.todayParts();
    this.year = today.year;
    this.month = today.month;
    this.mode = settings.calendarMonthStyle || "hijri";
    this.seedHijriMonth(settings.hijriRollover === "midnight" ? currentHijriDate : undefined);
    if (this.mode === "gregorian") {
      this.year = today.year;
      this.month = today.month;
    }
  }

  async onOpen() {
    this.modalEl.addClass("salah-calendar-modal");
    this.registerCalendarKeys();
    if (!this.currentHijriYear) {
      this.contentEl.empty();
      this.contentEl.createEl("p", { cls: "salah-calendar-loading", text: "Loading calendar…" });
      await this.findCurrentHijriMonth();
    }
    if (this.modalEl.isConnected) void this.render();
  }

  onClose(): void {
    window.clearTimeout(this.prefetchTimer);
    this.prefetchTimer = 0;
    this.prefetching.clear();
    super.onClose();
  }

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

  private async findCurrentHijriMonth(token?: number): Promise<boolean> {
    const requestToken = token ?? ++this.modeSequence;
    const requestedMode = this.mode;
    const today = this.todayParts();
    this.mode = "gregorian";
    this.year = today.year;
    this.month = today.month;
    try {
      const entries = await this.loadMonth();
      if (requestToken !== this.modeSequence) return false;
      const todayKey = this.todayKey();
      const todayEntry = entries.find(entry => entry.dateKey === todayKey);
      if (todayEntry) {
        this.currentHijriYear = todayEntry.hijriYear;
        this.currentHijriMonth = todayEntry.hijriMonth;
      }
    } catch (error) {
      console.warn("Salah calendar could not determine the current Hijri month.", error);
    }
    if (requestToken !== this.modeSequence) return false;
    const view = resolveCalendarView(requestedMode, this.currentHijriYear, this.currentHijriMonth, today);
    this.mode = view.mode;
    this.year = view.year;
    this.month = view.month;
    if (view.fellBack) new Notice("Couldn't determine the Hijri month; showing Gregorian months.", 10_000);
    return true;
  }

  private async selectMode(value: string) {
    const token = ++this.modeSequence;
    this.mode = value as CalendarMode;
    if (this.mode === "gregorian") {
      const today = this.todayParts();
      this.year = today.year;
      this.month = today.month;
    } else if (!this.currentHijriYear) {
      const resolved = await this.findCurrentHijriMonth(token);
      if (!resolved || token !== this.modeSequence) return;
    } else {
      this.year = this.currentHijriYear;
      this.month = this.currentHijriMonth;
    }
    if (token !== this.modeSequence) return;
    if (this.modalEl.isConnected) void this.render();
  }

  private async render(): Promise<void> {
    window.clearTimeout(this.prefetchTimer);
    this.prefetchTimer = 0;
    const sequence = ++this.loadSequence;
    this.contentEl.empty();
    this.selectedEntry = null;
    this.entries = [];
    const controls = this.contentEl.createDiv({ cls: "salah-calendar-controls" });
    new Setting(controls).setName("Calendar month style").addDropdown(dropdown => dropdown
      .addOption("hijri", "Hijri months")
      .addOption("gregorian", "Gregorian months")
      .setValue(this.mode)
      .onChange(value => void this.selectMode(value)));

    const navigation = controls.createDiv({ cls: "salah-calendar-navigation" });
    const previous = navigation.createEl("button", { attr: { "aria-label": "Previous month" } });
    addInlineIcon(previous, "chevron-left");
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
    const next = navigation.createEl("button", { attr: { "aria-label": "Next month" } });
    addInlineIcon(next, "chevron-right");
    previous.addEventListener("click", () => { this.shiftMonth(-1); void this.render(); });
    next.addEventListener("click", () => { this.shiftMonth(1); void this.render(); });

    const legend = this.contentEl.createDiv({ cls: "salah-calendar-legend" });
    this.legendEl = legend;
    this.renderLegend(legend);
    const grid = this.contentEl.createDiv({ cls: "salah-calendar-grid" });
    this.gridEl = grid;
    this.renderGridSkeleton(grid);
    const detail = this.contentEl.createDiv({ cls: "salah-calendar-detail", text: "Select a day to view its prayer times." });
    this.detailEl = detail;
    this.contentEl.createEl("p", {
      cls: "salah-calendar-disclaimer",
      text: "Hijri dates, especially months beyond the current one, are estimates and may differ from local moon sightings. Adjust the Hijri offset in settings to match your local authority.",
    });

    try {
      const entries = await this.loadMonth();
      if (sequence !== this.loadSequence || !this.contentEl.isConnected) return;
      if (!entries.length) throw new Error("No calendar dates were returned.");
      this.entries = entries;
      this.renderLegend(legend, entries);
      this.renderDays(grid, entries, detail);
      this.schedulePrefetch();
    } catch (error) {
      if (sequence !== this.loadSequence || !this.contentEl.isConnected) return;
      this.entries = [];
      this.resetGrid(grid);
      detail.empty();
      detail.createEl("p", { text: error instanceof Error ? error.message : "Unable to load this calendar month." });
      const retry = detail.createEl("button", { cls: "salah-calendar-retry", text: "Retry", attr: { type: "button" } });
      retry.addEventListener("click", () => void this.render());
      console.warn("Salah calendar could not be loaded.", error);
    }
  }

  private schedulePrefetch(): void {
    window.clearTimeout(this.prefetchTimer);
    this.prefetchTimer = window.setTimeout(() => {
      this.prefetchTimer = 0;
      if (this.modalEl.isConnected) void this.prefetchNeighbors();
    }, PREFETCH_DELAY_MS);
  }

  private async prefetchNeighbors(): Promise<void> {
    const mode = this.mode;
    const targets = [-1, 1].map(amount => {
      const target = this.targetMonth(amount);
      return { mode, year: target.year, month: target.month };
    });
    if (!this.modalEl.isConnected) return;
    await Promise.all(targets.map(target => this.prefetchMonth(target)));
  }

  private async prefetchMonth(target: { mode: CalendarMode; year: number; month: number }): Promise<void> {
    if (!this.modalEl.isConnected) return;
    const coordinates = this.settings.coordinates;
    if (!coordinates) return;
    const key = calendarMonthCacheKey({
      mode: target.mode,
      year: target.year,
      month: target.month,
      offset: this.settings.hijriOffset || 0,
      latitude: coordinates.latitude,
      longitude: coordinates.longitude,
      method: this.settings.calculationMethod,
      latitudeAdjustmentMethod: this.settings.latitudeAdjustmentMethod,
    });
    if (composedMonthCache.peek(key) !== undefined || this.prefetching.has(key)) return;
    this.prefetching.add(key);
    try {
      await this.loadMonth(target);
    } catch (error) {
      console.debug("Salah calendar could not prefetch an adjacent month.", error);
    } finally {
      this.prefetching.delete(key);
    }
  }

  private renderGridSkeleton(grid: HTMLElement): void {
    this.resetGrid(grid);
    for (let index = 0; index < 42; index++) {
      grid.createDiv({ cls: "salah-calendar-placeholder", attr: { "aria-hidden": "true" } });
    }
  }

  private resetGrid(grid: HTMLElement): void {
    grid.empty();
    for (const day of WEEKDAYS) grid.createDiv({ cls: "salah-calendar-weekday", text: day });
  }

  private targetMonth(amount: number): { year: number; month: number } {
    if (this.mode === "gregorian") {
      const date = new Date(this.year, this.month - 1 + amount, 1);
      return { year: date.getFullYear(), month: date.getMonth() + 1 };
    }
    const absolute = this.year * 12 + (this.month - 1) + amount;
    return { year: Math.floor(absolute / 12), month: modulo(absolute, 12) + 1 };
  }

  private shiftMonth(amount: number) {
    const target = this.targetMonth(amount);
    this.year = target.year;
    this.month = target.month;
  }

  private registerCalendarKeys(): void {
    const isFormField = (): boolean => {
      const active = this.modalEl.ownerDocument.activeElement as HTMLElement | null;
      return !!active && (active.tagName === "INPUT" || active.tagName === "SELECT" || active.tagName === "TEXTAREA" || active.isContentEditable);
    };
    const bind = (modifiers: Modifier[], key: string, action: () => void): void => {
      this.scope.register(modifiers, key, event => {
        if (event.ctrlKey || event.metaKey || event.altKey) return true;
        if (isFormField()) return true;
        event.preventDefault();
        action();
        return false;
      });
    };
    for (const key of ["t", "d"]) bind([], key, () => void this.goToToday());
    bind([], "n", () => void this.jumpToEvent(1));
    bind([], "p", () => void this.jumpToEvent(-1));
    bind([], "s", () => void this.toggleCalendarStyle());
    bind(["Shift"], "ArrowRight", () => this.moveMonth(1));
    bind(["Shift"], "ArrowLeft", () => this.moveMonth(-1));
    bind(["Shift"], "l", () => this.moveMonth(1));
    bind(["Shift"], "h", () => this.moveMonth(-1));
    bind([], "ArrowLeft", () => this.moveSelection(-1));
    bind([], "ArrowRight", () => this.moveSelection(1));
    bind([], "ArrowUp", () => this.moveSelection(-7));
    bind([], "ArrowDown", () => this.moveSelection(7));
    bind([], "h", () => this.moveSelection(-1));
    bind([], "l", () => this.moveSelection(1));
    bind([], "k", () => this.moveSelection(-7));
    bind([], "j", () => this.moveSelection(7));
  }

  private moveMonth(amount: number): void {
    this.shiftMonth(amount);
    void this.render();
  }

  private async toggleCalendarStyle(): Promise<void> {
    await this.selectMode(this.mode === "hijri" ? "gregorian" : "hijri");
  }

  private async goToToday(): Promise<void> {
    if (this.mode === "hijri") {
      if (!this.currentHijriYear && !(await this.findCurrentHijriMonth())) return;
      if (this.mode === "hijri") {
        if (!this.currentHijriYear) return;
        this.year = this.currentHijriYear;
        this.month = this.currentHijriMonth;
      } else {
        const today = this.todayParts();
        this.year = today.year;
        this.month = today.month;
      }
    } else {
      const today = this.todayParts();
      this.year = today.year;
      this.month = today.month;
    }
    await this.render();
    this.gridEl?.querySelector<HTMLElement>(".salah-calendar-today")?.click();
  }

  private moveSelection(step: number): void {
    const cells = Array.from(this.gridEl?.querySelectorAll<HTMLElement>(".salah-calendar-day") ?? []);
    if (!cells.length) return;
    const selectedDate = this.selectedEntry?.api.date.gregorian.date;
    const selectedIndex = selectedDate ? cells.findIndex(cell => cell.getAttribute("data-date") === selectedDate) : -1;
    let nextIndex: number;
    if (selectedIndex >= 0) {
      nextIndex = selectedIndex + step;
    } else {
      const todayIndex = cells.findIndex(cell => cell.classList.contains("salah-calendar-today"));
      nextIndex = todayIndex >= 0 ? todayIndex : 0;
    }
    nextIndex = Math.max(0, Math.min(cells.length - 1, nextIndex));
    const next = cells[nextIndex];
    next.click();
    next.focus();
  }

  private referenceHijriDate(direction: 1 | -1): HijriDateRef {
    if (this.selectedEntry) {
      return {
        year: this.selectedEntry.hijriYear,
        month: this.selectedEntry.hijriMonth,
        day: this.selectedEntry.hijriDay,
      };
    }
    const todayKey = this.todayKey();
    const todayEntry = this.entries.find(entry => entry.dateKey === todayKey);
    if (todayEntry) {
      return { year: todayEntry.hijriYear, month: todayEntry.hijriMonth, day: todayEntry.hijriDay };
    }
    if (this.entries.length) {
      const edge = direction > 0 ? this.entries[0] : this.entries[this.entries.length - 1];
      return {
        year: edge.hijriYear,
        month: edge.hijriMonth,
        day: edge.hijriDay + (direction > 0 ? -1 : 1),
      };
    }
    return {
      year: this.currentHijriYear || this.year,
      month: this.currentHijriMonth || this.month,
      day: direction > 0 ? 0 : 32,
    };
  }

  private async jumpToEvent(direction: 1 | -1): Promise<void> {
    if (!this.entries.length) return;
    try {
      await this.jumpToEventTarget(direction);
    } catch (error) {
      console.warn("Salah calendar could not navigate to the special event.", error);
    }
  }

  private async jumpToEventTarget(direction: 1 | -1): Promise<void> {
    let reference = this.referenceHijriDate(direction);
    for (let attempt = 0; attempt < 6; attempt++) {
      const target = findSpecialEventDate(reference, direction);
      if (!target) return;
      const monthEntries = await this.fetchCalendarMonth("hijriCalendar", target.year, target.month);
      const targetEntry = monthEntries.find(entry => entry.hijriDay === target.day);
      if (!targetEntry) {
        reference = target;
        continue;
      }
      if (this.mode === "hijri") {
        this.year = target.year;
        this.month = target.month;
        await this.render();
        this.gridEl?.querySelector<HTMLElement>(`[data-hijri-day="${target.day}"]`)?.click();
      } else {
        const offset = this.settings.hijriOffset || 0;
        const date = shiftGregorianDate(targetEntry.api.date.gregorian.date, -offset);
        const match = /^(\d{1,2})-(\d{1,2})-(\d{4})$/.exec(date);
        if (!match) return;
        this.year = Number(match[3]);
        this.month = Number(match[2]);
        await this.render();
        this.gridEl?.querySelector<HTMLElement>(`[data-date="${date}"]`)?.click();
      }
      return;
    }
  }

  private monthLabel(year: number, month: number): string {
    if (this.mode === "hijri") return `${HIJRI_MONTH_NAMES[month - 1]} ${year} AH`;
    return `${GREGORIAN_MONTHS[month - 1]} ${year}`;
  }

  private renderLegend(legend: HTMLElement, entries?: CalendarEntry[]) {
    const highlights = this.settings.calendarHighlights;
    legend.empty();
    const add = (text: string, color: string, enabled: boolean, toggle: (value: boolean) => void): void => {
      const item = legend.createEl("button", {
        cls: "salah-calendar-legend-item",
        attr: {
          type: "button",
          "aria-label": text,
          "aria-pressed": String(enabled),
          title: enabled ? "Hide highlight" : "Show highlight",
        },
      });
      item.toggleClass("is-disabled", !enabled);
      item.style.setProperty("--salah-legend-color", color);
      item.createSpan({ text });
      item.addEventListener("click", () => {
        toggle(!enabled);
        this.commitHighlights();
      });
    };
    add("13–15: monthly fast", highlightColor(highlights, "monthly"), highlights.monthly, value => { highlights.monthly = value; });
    add("Mon / Thu: weekly fast", highlightColor(highlights, "weekly"), highlights.weekly, value => { highlights.weekly = value; });
    add("Friday: Jumu'ah", highlightColor(highlights, "jummah"), highlights.jummah, value => { highlights.jummah = value; });
    if (!entries) return;

    const seen = new Set<string>();
    for (const entry of entries) {
      for (const definition of specialDaysForDay(entry.hijriDay, entry.hijriMonth)) {
        const key = definition.id + "|" + definition.name;
        if (seen.has(key)) continue;
        seen.add(key);
        const enabled = highlights.special && isSpecialHighlightEnabled(highlights, definition.id);
        add(`${definition.name} · ${entry.hijriDay} ${HIJRI_MONTH_NAMES[entry.hijriMonth - 1]}`, highlightColor(highlights, definition.id), enabled, value => {
          if (value) {
            highlights.special = true;
            highlights.specialEvents[definition.id] = true;
          } else {
            highlights.specialEvents[definition.id] = false;
          }
        });
      }
    }
  }

  private commitHighlights(): void {
    this.onSettingsChange?.();
    const selectedDate = this.selectedEntry?.api.date.gregorian.date;
    if (this.legendEl) this.renderLegend(this.legendEl, this.entries.length ? this.entries : undefined);
    if (this.gridEl && this.detailEl && this.entries.length) {
      this.renderDays(this.gridEl, this.entries, this.detailEl);
      if (selectedDate) this.gridEl.querySelector<HTMLElement>(`[data-date="${selectedDate}"]`)?.click();
    }
  }

  private async loadMonth(target?: { mode: CalendarMode; year: number; month: number }): Promise<CalendarEntry[]> {
    const coordinates = this.settings.coordinates;
    if (!coordinates) throw new Error("Set a location in plugin settings to view the calendar.");
    const mode = target?.mode ?? this.mode;
    const year = target?.year ?? this.year;
    const month = target?.month ?? this.month;
    const offset = this.settings.hijriOffset || 0;
    const cacheKey = calendarMonthCacheKey({
      mode,
      year,
      month,
      offset,
      latitude: coordinates.latitude,
      longitude: coordinates.longitude,
      method: this.settings.calculationMethod,
      latitudeAdjustmentMethod: this.settings.latitudeAdjustmentMethod,
    });
    const cached = composedMonthCache.get(cacheKey);
    if (cached && cached.length) return cached;

    let complete = true;
    let result: CalendarEntry[];
    if (mode === "hijri") {
      const targetEntries = await this.fetchCalendarMonth("hijriCalendar", year, month);
      if (!offset) {
        result = targetEntries;
      } else {
        const shiftedDates = targetEntries.map(target => ({
          target,
          key: normalizeCalendarDateKey(shiftGregorianDate(target.api.date.gregorian.date, -offset)),
        }));
        const needed = new Set<string>();
        for (const item of shiftedDates) {
          if (item.key) needed.add(monthKeyFromDateKey(item.key));
        }
        const months = await Promise.all(Array.from(needed, async key => {
          const [targetYear, targetMonth] = key.split("-").map(Number);
          try {
            return await this.fetchCalendarMonth("calendar", targetYear, targetMonth);
          } catch (error) {
            complete = false;
            console.warn("Salah calendar could not load a shifted Gregorian month.", error);
            return [] as CalendarEntry[];
          }
        }));
        if (!complete) throw new Error("Unable to load all dates for this calendar month. Try again.");
        const entriesByDate = new Map<string, CalendarEntry>();
        for (const entries of months) {
          for (const entry of entries) entriesByDate.set(entry.dateKey, entry);
        }
        result = relabelHijriMonth(targetEntries, offset, entriesByDate);
      }
    } else {
      const baseEntries = await this.fetchCalendarMonth("calendar", year, month);
      if (!offset) {
        result = baseEntries;
      } else {
        const needed = new Set<string>();
        for (const entry of baseEntries) {
          const key = normalizeCalendarDateKey(shiftGregorianDate(entry.api.date.gregorian.date, offset));
          if (key) needed.add(monthKeyFromDateKey(key));
        }
        const labels = new Map<string, HijriLabel>();
        const monthLabels = await Promise.all(Array.from(needed, async key => {
          const [targetYear, targetMonth] = key.split("-").map(Number);
          try {
            return await this.fetchHijriLabelsMonth(targetYear, targetMonth);
          } catch (error) {
            complete = false;
            console.warn("Salah calendar could not load shifted Hijri labels.", error);
            return new Map<string, HijriLabel>();
          }
        }));
        if (!complete) throw new Error("Unable to load all Hijri labels for this calendar month. Try again.");
        for (const monthMap of monthLabels) {
          for (const [dateKey, label] of monthMap) labels.set(dateKey, label);
        }
        result = relabelGregorianMonth(baseEntries, offset, labels);
      }
    }
    if (complete) composedMonthCache.set(cacheKey, result);
    return result;
  }

  private async fetchCalendarMonth(endpoint: string, year: number, month: number): Promise<CalendarEntry[]> {
    const query = new URLSearchParams({
      latitude: String(this.settings.coordinates?.latitude),
      longitude: String(this.settings.coordinates?.longitude),
      method: String(this.settings.calculationMethod),
      adjustment: "0",
    });
    if (this.settings.latitudeAdjustmentMethod) {
      query.set("latitudeAdjustmentMethod", String(this.settings.latitudeAdjustmentMethod));
    }
    const key = `${endpoint}/${year}/${month}?${query}`;
    return responseCache.load(key, async () => {
      const payload = await requestJson<CalendarResponse>(
        `https://api.aladhan.com/v1/${endpoint}/${year}/${month}?${query}`,
        "Calendar service",
      );
      if (payload.code !== 200 || !Array.isArray(payload.data)) throw new Error("The calendar service returned invalid data.");
      const entries = mapCalendarDates(payload.data);
      if (!entries.length) throw new Error("The calendar service returned no calendar dates.");
      return entries;
    });
  }

  private async fetchHijriLabelsMonth(year: number, month: number): Promise<Map<string, HijriLabel>> {
    const key = `${year}/${month}`;
    return hijriLabelCache.load(key, async () => {
      try {
        const payload = await requestJson<HijriCalendarResponse>(
          `https://api.aladhan.com/v1/gToHCalendar/${month}/${year}`,
          "Hijri calendar service",
        );
        if (payload.code !== 200 || !Array.isArray(payload.data)) throw new Error("The Hijri calendar service returned invalid data.");
        const labels = new Map<string, HijriLabel>();
        for (const item of payload.data) {
          const dateKey = normalizeCalendarDateKey(item.gregorian.date);
          const day = parseHijriComponent(item.hijri.day, 1, 30);
          const hijriMonth = parseHijriComponent(item.hijri.month.number, 1, 12);
          const hijriYear = parseHijriComponent(item.hijri.year, 1, 9999);
          if (!dateKey || day === null || hijriMonth === null || hijriYear === null) {
            continue;
          }
          labels.set(dateKey, { day, month: hijriMonth, year: hijriYear });
        }
        if (!labels.size || labels.size !== payload.data.length) {
          throw new Error("The Hijri calendar service returned invalid data.");
        }
        return labels;
      } catch (error) {
        console.warn("Salah calendar: Hijri label endpoint failed; using the full calendar response.", error);
        throw error;
      }
    }).catch(async (error: unknown) => {
      console.warn("Salah calendar: retrying Hijri labels through the full calendar response.", error);
      const entries = await this.fetchCalendarMonth("calendar", year, month);
      const labels = new Map<string, HijriLabel>();
      for (const entry of entries) {
        labels.set(entry.dateKey, { day: entry.hijriDay, month: entry.hijriMonth, year: entry.hijriYear });
      }
      if (!labels.size) throw new Error("The calendar service returned no Hijri labels.");
      return labels;
    });
  }

  private renderDays(grid: HTMLElement, entries: CalendarEntry[], detail: HTMLElement) {
    this.resetGrid(grid);
    const firstDay = entries[0].gregorian.getDay();
    const mondayFirstOffset = (firstDay + 6) % 7;
    const todayKey = this.todayKey();
    let cells = 0;
    for (; cells < mondayFirstOffset; cells++) grid.createDiv({ cls: "salah-calendar-empty" });
    for (const entry of entries) {
      cells++;
      const highlights = highlightsForDay(
        { hijriDay: entry.hijriDay, hijriMonth: entry.hijriMonth, weekday: entry.gregorian.getDay() },
        this.settings.calendarHighlights,
      );
      const highlightLabel = highlights.length ? "; " + highlights.map(item => item.label).join(", ") : "";
      const cell = grid.createEl("button", {
        cls: "salah-calendar-day",
        attr: {
          "aria-label": `${entry.api.date.gregorian.weekday.en}, ${entry.api.date.gregorian.date}; Hijri ${entry.hijriDay} ${HIJRI_MONTH_NAMES[entry.hijriMonth - 1]} ${entry.hijriYear}${highlightLabel}`,
          "data-date": entry.api.date.gregorian.date,
          "data-hijri-day": String(entry.hijriDay),
        },
      });
      cell.createSpan({ cls: "salah-calendar-gregorian", text: String(entry.gregorian.getDate()) });
      cell.createSpan({ cls: "salah-calendar-hijri", text: String(entry.hijriDay) });
      this.applyHighlights(cell, highlights);
      if (entry.dateKey === todayKey) {
        cell.addClass("salah-calendar-today");
        cell.setAttr("aria-current", "date");
      }
      cell.addEventListener("click", () => {
        grid.querySelectorAll(".salah-calendar-day.is-selected").forEach(selected => selected.removeClass("is-selected"));
        cell.addClass("is-selected");
        this.selectedEntry = entry;
        void this.renderDetails(entry, detail);
      });
    }
    for (; cells < 42; cells++) grid.createDiv({ cls: "salah-calendar-empty" });
  }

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

  private todayParts(): { year: number; month: number; day: number; key: string } {
    const parts = locationDateParts(new Date(), this.timeZone);
    return { year: parts.year, month: parts.month, day: parts.day, key: `${parts.year}-${parts.month}-${parts.day}` };
  }

  private todayKey(): string {
    return this.todayParts().key;
  }

  private adjustedPrayerTime(name: string, value: string): string {
    const base = parseClockMinutes(value);
    if (base === null) return value;
    const offset = this.settings.prayerTimeOffsets?.[name] || 0;
    return formatTime(base + offset);
  }

  private async renderDetails(entry: CalendarEntry, detail: HTMLElement) {
    detail.empty();
    const heading = detail.createEl("h3");
    const dateLabel = heading.createSpan({ cls: "salah-calendar-detail-date" });
    addInlineIcon(dateLabel, "calendar-days");
    dateLabel.createSpan({ text: `${entry.api.date.gregorian.weekday.en}, ${entry.api.date.gregorian.date} · ${entry.hijriDay} ${HIJRI_MONTH_NAMES[entry.hijriMonth - 1]} ${entry.hijriYear}` });
    const eventNames = Array.from(new Set(specialDaysForDay(entry.hijriDay, entry.hijriMonth).map(day => day.name)));
    if (eventNames.length) {
      const label = eventNames.join(" · ");
      heading.createSpan({ cls: "salah-calendar-event-name", text: label, attr: { title: label } });
    }
    const rows = detail.createDiv({ cls: "salah-calendar-times" });
    const adjusted = new Map<string, string>();
    for (const name of ["Fajr", "Sunrise", "Dhuhr", "Asr", "Maghrib", "Isha"]) {
      const time = entry.api.timings[name];
      if (time) adjusted.set(name, this.adjustedPrayerTime(name, time));
    }
    const jumuah = entry.gregorian.getDay() === 5 && this.settings.jumuah.enabled
      ? resolveJumuahTimes(this.settings.jumuah, Array.from(adjusted, ([name, time]) => ({ name, time })))
      : null;
    const usesJumuah = Boolean(jumuah && (jumuah.khutbah || jumuah.iqama));
    for (const [name, value] of adjusted) {
      const row = rows.createDiv({ cls: "salah-calendar-time-row" });
      row.createSpan({ cls: `salah-prayer-${name.toLowerCase()}`, text: name });
      row.createSpan({ text: displayTime(value, this.settings.use24HourTime) });
      if (name === "Dhuhr" && usesJumuah && jumuah) {
        const jumuahRow = rows.createDiv({ cls: "salah-calendar-time-row salah-schedule-jumuah" });
        const khutbah = jumuah.khutbah ? displayTime(jumuah.khutbah, this.settings.use24HourTime) : "—";
        const iqama = jumuah.iqama ? displayTime(jumuah.iqama, this.settings.use24HourTime) : "—";
        jumuahRow.createSpan({ text: "Jumu'ah" });
        jumuahRow.createSpan({ text: `${khutbah} [${iqama}]` });
      }
    }
    const maghrib = adjusted.get("Maghrib");
    const fajr = adjusted.get("Fajr");
    if (!maghrib || !fajr) return;
    const nextFajr = (await this.nextDayFajr(entry)) ?? fajr;
    if (!this.modalEl.isConnected || this.selectedEntry !== entry) return;
    const midnight = calculateMidnight(maghrib, nextFajr);
    const lastThird = calculateLastThird(maghrib, nextFajr);
    if (midnight) {
      const row = rows.createDiv({ cls: "salah-calendar-time-row" });
      row.createSpan({ text: "Midnight" });
      row.createSpan({ text: displayTime(midnight, this.settings.use24HourTime) });
    }
    if (!lastThird) return;
    const row = rows.createDiv({ cls: "salah-calendar-time-row" });
    row.createSpan({ text: "Last third" });
    row.createSpan({ text: displayTime(lastThird, this.settings.use24HourTime) });
  }

  private async nextDayFajr(entry: CalendarEntry): Promise<string | null> {
    const nextDate = shiftGregorianDate(entry.api.date.gregorian.date, 1);
    const nextKey = normalizeCalendarDateKey(nextDate);
    const inMonth = nextKey ? this.entries.find(item => item.dateKey === nextKey) : undefined;
    if (inMonth) return this.adjustedPrayerTime("Fajr", inMonth.api.timings.Fajr);
    if (!nextKey) return null;
    try {
      const [year, month] = nextKey.split("-").map(Number);
      const entries = await this.fetchCalendarMonth("calendar", year, month);
      const next = entries.find(item => item.dateKey === nextKey);
      return next ? this.adjustedPrayerTime("Fajr", next.api.timings.Fajr) : null;
    } catch (error) {
      console.warn("Salah calendar could not load the next day's Fajr.", error);
      return null;
    }
  }
}

function modulo(value: number, divisor: number): number {
  return (value % divisor + divisor) % divisor;
}
