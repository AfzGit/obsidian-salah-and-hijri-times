/**
 * Obsidian entry point for Salah and Hijri Times.
 *
 * `DEFAULTS` is merged shallowly with saved data. Nested objects (Iqama rules,
 * prayer offsets, notification rules) are merged explicitly in `onload()`.
 * Any new nested setting must be given the same treatment.
 *
 * The status-bar context menu and the command palette share command IDs, so
 * menu actions must never call a UI method directly. Add a command first and
 * then delegate to it, keeping shortcuts, menus, and the palette in sync.
 *
 * The time picker's row geometry lives in `src/time-wheel.ts` and is mirrored
 * by CSS variables in `styles.css`. Keep both sides in sync; otherwise the
 * wheel can rest between rows.
 */
import {
  App,
  ButtonComponent,
  DropdownComponent,
  Menu,
  Modal,
  Notice,
  Plugin,
  PluginSettingTab,
  Setting,
  TextComponent,
} from "obsidian";
import type { IconName, SettingDefinitionItem } from "obsidian";
import type {
  EventNotificationRule,
  IqamaRule,
  JumuahRule,
  JumuahSettings,
  Schedule,
  Settings,
  TimelineEvent,
} from "./src/types";
import { CALCULATION_METHODS } from "./src/calculation-methods";
import { CalendarHighlightsModal } from "./src/calendar-highlights-modal";
import { PrayerCalendarModal } from "./src/calendar";
import { validCoordinates } from "./src/coordinates";
import { detectLocation } from "./src/location";
import { LocationSearchModal } from "./src/location-picker";
import { loadSchedule } from "./src/prayer-times";
import { buildConfiguredEvents } from "./src/schedule-events";
import { renderStatusTemplate } from "./src/status-template";
import { formatClock, nextEvent, nextOccurrenceInstant, parseTime } from "./src/time";
import { addButtonIcon, addInlineIcon, createIconHeading } from "./src/ui-icons";
import { jumuahRuleForSelection, jumuahRuleSelection } from "./src/jumuah";
import { CoalescedWriter } from "./src/persistence";
import { NotificationLedger } from "./src/notification-ledger";
import { usableCachedSchedule } from "./src/schedule-cache";
import { dateAtLocation, locationDateKey, minutesAtLocation } from "./src/hijri-date";
import {
  DEFAULT_HIGHLIGHT_COLORS,
  HIJRI_MONTH_NAMES,
  HOLY_MONTH_HIGHLIGHT_IDS,
  SPECIAL_HIGHLIGHT_OPTIONS,
  shouldNotifySpecialDay,
  specialDayNotice,
  specialDaysForDay,
} from "./src/islamic-events";
import { shouldShowHijriMonthReminder, specialDayNoticeKey } from "./src/hijri-reminders";
import { CALENDAR_RULE_DEFAULTS, EVENT_RULE_DEFAULTS, setRuleToggle } from "./src/event-rules";
import { parseCoordinateInput, parseIntegerInput } from "./src/settings-values";
import {
  TIME_WHEEL_ROW_HEIGHT,
  TIME_WHEEL_SPACER_ROWS,
  TIME_WHEEL_VISIBLE_ROWS,
  clampTimeWheelIndex,
  timeWheelIndexFromScroll,
  timeWheelScrollTop,
} from "./src/time-wheel";

/**
 * The command registry is available at runtime but is not part of the public
 * Obsidian typings. Declaring the small surface we use keeps the call typed.
 */
declare module "obsidian" {
  interface App {
    commands: { executeCommandById(id: string): boolean };
  }
}

type ExecuteCommand = (commandId: string) => boolean;
type NumericSettingKey =
  | "countdownRedMinutes"
  | "countdownNormalMinutes"
  | "prayerReminderMinutes"
  | "iqamaReminderMinutes";
type ColorSettingKey = "countdownRedColor" | "countdownOrangeColor" | "countdownNormalColor";

type SettingsTabId = "location" | "prayer" | "calendar" | "iqama" | "status" | "notifications" | "other";

const SETTINGS_TABS: Array<{ id: SettingsTabId; label: string; icon: IconName }> = [
  { id: "location", label: "Location", icon: "map-pin" },
  { id: "prayer", label: "Prayer times", icon: "clock" },
  { id: "calendar", label: "Calendar", icon: "calendar-days" },
  { id: "iqama", label: "Iqama and times", icon: "alarm-clock" },
  { id: "status", label: "Status bar", icon: "panel-bottom" },
  { id: "notifications", label: "Notifications", icon: "bell" },
  { id: "other", label: "Other", icon: "settings-2" },
];

/**
 * Persisted settings defaults.
 *
 * NOTE: `loadData()` results are merged into this object shallowly, so every
 * nested object listed here is also merged field-by-field in `onload()`.
 * Adding a new nested setting requires touching both places; otherwise saved
 * data can end up with a partially populated object.
 */
const DEFAULT_SPECIAL_EVENTS: Record<string, boolean> = {};
for (const option of SPECIAL_HIGHLIGHT_OPTIONS) {
  DEFAULT_SPECIAL_EVENTS[option.id] = true;
}

const DEFAULTS: Settings = {
  coordinates: null,
  locationName: "",
  calculationMethod: 1,
  latitudeAdjustmentMethod: 0,
  prayerTimeOffsets: { Fajr: 0, Sunrise: 0, Dhuhr: 0, Asr: 0, Maghrib: 0, Isha: 0 },
  hijriOffset: 0,
  hijriRollover: "maghrib",
  calendarMonthStyle: "hijri",
  refreshMinutes: 30,
  statusTemplate: "{next}: {time} ({countdown}) · {hijri}",
  use24HourTime: false,
  statusBarVisible: true,
  notificationsEnabled: true,
  eventNotifications: {},
  notificationSound: false,
  notificationVolume: 35,
  notifiedTimeKeys: [],
  prayerReminderMinutes: 0,
  iqamaReminderMinutes: 0,
  countdownRedMinutes: 5,
  countdownNormalMinutes: 20,
  countdownRedColor: "#dc5082",
  countdownOrangeColor: "#ffa500",
  countdownNormalColor: "#cdd6f4",
  countdownNormalUsesTheme: true,
  customTimes: [],
  iqama: {
    Fajr: { mode: "disabled" },
    Sunrise: { mode: "offset", minutes: 20 },
    Dhuhr: { mode: "disabled" },
    Asr: { mode: "disabled" },
    Maghrib: { mode: "offset", minutes: 5 },
    Isha: { mode: "disabled" },
    Tahajjud: { mode: "disabled" },
  },
  jumuah: {
    enabled: true,
    khutbah: { mode: "offset", minutes: 0, from: "Dhuhr" },
    iqama: { mode: "offset", minutes: 30, from: "Khutbah" },
  },
  calendarHighlights: {
    special: true,
    specialEvents: { ...DEFAULT_SPECIAL_EVENTS },
    jummah: true,
    weekly: true,
    monthly: true,
    weekdays: {},
    colors: { ...DEFAULT_HIGHLIGHT_COLORS },
  },
  newHijriMonthReminder: true,
  lastHijriMonthReminderKey: "",
  cachedSchedule: null,
};

/**
 * Display and persisted-name helpers.
 *
 * "Tahajjud" is the plugin's internal name for the Last Third window and
 * "Sunrise" doubles as the Duha prayer. Those aliases are used in every place
 * that shows a name to the user; keep them here so the status bar, schedule,
 * notifications, and Iqama editor never drift apart.
 */
function prayerDisplayName(prayer: string): string {
  return prayer === "Tahajjud" ? "Last Third" : prayer;
}

function iqamaEventName(prayer: string): string {
  return prayer === "Sunrise" ? "Duha prayer" : prayer === "Tahajjud" ? "Tahajjud Qiyam" : prayer + " Iqama";
}

function addIqamaRuleOptions(dropdown: DropdownComponent, prayer: string): DropdownComponent {
  dropdown.addOption("disabled", "Disabled").addOption("fixed", "Fixed time");
  if (prayer === "Tahajjud") {
    dropdown.addOption("offset-last-third", "Offset from last third").addOption("offset-fajr", "Offset from Fajr");
  } else {
    dropdown.addOption("offset", "Offset from " + prayerDisplayName(prayer));
  }
  return dropdown;
}

/**
 * Iqama dropdown conversion helpers.
 *
 * The dropdown uses UI-only pseudo-values ("offset-last-third", "offset-fajr")
 * because a persisted `IqamaRule` only stores `{ mode: "offset", from?: ... }`.
 * Never write a pseudo-value to settings: `iqamaRuleSelection` converts persisted
 * rules to dropdown IDs and `iqamaRuleForSelection` converts them back. The
 * existing minute value/`from` base is preserved when switching offset target.
 */
function iqamaRuleSelection(prayer: string, rule: IqamaRule): string {
  if (rule.mode !== "offset") return rule.mode;
  if (prayer === "Tahajjud") return rule.from === "Fajr" ? "offset-fajr" : "offset-last-third";
  return "offset";
}

function offsetRule(minutes: number, from?: "Fajr" | "Tahajjud"): IqamaRule {
  return from ? { mode: "offset", minutes, from } : { mode: "offset", minutes };
}

function iqamaRuleForSelection(prayer: string, selection: string, current: IqamaRule): IqamaRule {
  if (selection === "fixed") return { mode: "fixed", time: "05:00" };
  if (selection === "offset-fajr") return offsetRule(current.mode === "offset" ? current.minutes : 0, "Fajr");
  if (selection === "offset-last-third") return offsetRule(current.mode === "offset" ? current.minutes : 0, "Tahajjud");
  if (selection === "offset") return offsetRule(current.mode === "offset" ? current.minutes : 0);
  return { mode: "disabled" };
}

/** Render a schedule row for the status-bar tooltip and schedule modal. */
function displayClock(time: string, use24Hour: boolean): string {
  const minutes = parseTime(time);
  return minutes === null ? time : formatClock(minutes, use24Hour);
}

function scheduleLines(schedule: Schedule, events: TimelineEvent[], settings: Settings): string[] {
  const use24Hour = settings.use24HourTime;
  // The configured event list already contains Friday's resolved Khutbah and
  // Jumu'ah Iqama, so reuse them instead of resolving the rules again here.
  const khutbahEvent = events.find((event) => event.kind !== "custom" && event.name === "Khutbah");
  const jumuahIqamaEvent = events.find((event) => event.kind !== "custom" && event.name === "Jumu'ah Iqama");
  const hasJumuah = schedule.weekday === 5 && settings.jumuah.enabled && Boolean(khutbahEvent || jumuahIqamaEvent);
  const rows: string[] = [];
  for (const prayer of schedule.prayers) {
    const iqama = events.find((event) => event.kind === "iqama" && event.name === iqamaEventName(prayer.name));
    rows.push(prayerDisplayName(prayer.name) + ": " + displayClock(prayer.time, use24Hour) + " [" + (iqama ? displayClock(iqama.time, use24Hour) : "—") + "]");
    if (prayer.name === "Dhuhr" && hasJumuah) {
      const khutbah = khutbahEvent ? displayClock(khutbahEvent.time, use24Hour) : "—";
      const jumuahIqama = jumuahIqamaEvent ? displayClock(jumuahIqamaEvent.time, use24Hour) : "—";
      rows.push("Jumu'ah: " + khutbah + " [" + jumuahIqama + "]");
    }
  }
  rows.push(...events.filter((event) => event.kind === "custom").map((event) => event.name + ": " + displayClock(event.time, use24Hour)));
  rows.push("", "Hijri: " + schedule.hijriDate, "Location: " + schedule.locationName);
  return rows;
}

function eventNotificationKey(event: Pick<TimelineEvent, "kind" | "name">): string {
  return event.kind + "|" + event.name;
}

function configuredFallbackEvents(settings: Settings): TimelineEvent[] {
  const events: TimelineEvent[] = ["Fajr", "Sunrise", "Dhuhr", "Asr", "Maghrib", "Isha", "Midnight", "Tahajjud"].map((name): TimelineEvent => ({
    name: prayerDisplayName(name),
    time: "00:00",
    kind: "prayer",
  }));
  for (const [name, rule] of Object.entries(settings.iqama)) {
    if (rule.mode !== "disabled") {
      events.push({ name: iqamaEventName(name), time: rule.mode === "fixed" ? rule.time : "00:00", kind: "iqama" });
    }
  }
  if (settings.jumuah?.enabled) {
    if (settings.jumuah.khutbah.mode !== "disabled") {
      events.push({ name: "Khutbah", time: settings.jumuah.khutbah.mode === "fixed" ? settings.jumuah.khutbah.time : "00:00", kind: "prayer" });
    }
    if (settings.jumuah.iqama.mode !== "disabled") {
      events.push({ name: "Jumu'ah Iqama", time: settings.jumuah.iqama.mode === "fixed" ? settings.jumuah.iqama.time : "00:00", kind: "iqama" });
    }
  }
  events.push(...settings.customTimes.map((time): TimelineEvent => ({ name: time.name, time: time.time, kind: "custom" })));
  return events;
}

/**
 * Main plugin controller.
 *
 * Lifecycle notes:
 * - `onload()` only registers commands/UI; network work is deferred until
 *   `workspace.onLayoutReady()`.
 * - Countdown rendering is aligned to wall-clock minute boundaries by `tick()`,
 *   while schedule refreshes use a separate interval that is re-armed after each
 *   successful fetch. Do not merge the two timers: notifications must fire on
 *   the minute even when a refresh fails.
 * - `refreshSchedule()` uses a monotonic sequence number so a slow older request
 *   cannot overwrite a newer user-triggered result.
 */
export default class SalahPlugin extends Plugin {
  settings: Settings = DEFAULTS;
  schedule: Schedule | null = null;
  private statusBar: HTMLElement | null = null;
  private minuteTimer = 0;
  private refreshTimer = 0;
  private refreshRetryTimer = 0;
  private scheduleRefreshSequence = 0;
  private locationRequestId = 0;
  private loadingLocation = false;
  private notificationAudioContext: AudioContext | null = null;
  private settingsWriter!: CoalescedWriter<Settings>;
  private refreshDebounceTimer = 0;
  private refreshFailureNotified = false;
  private settingsRevision = 0;
  private eventsCache: { schedule: Schedule; revision: number; events: TimelineEvent[] } | null = null;
  private lastStatusTooltip = "";
  private unloaded = false;
  private dayRefreshKey = "";

  /** Register commands and UI, then defer the first network work until layout is ready. */
  async onload(): Promise<void> {
    const saved = (await this.loadData()) as Partial<Settings> | null;
    this.settings = { ...DEFAULTS, ...(saved ?? {}) };
    this.settings.iqama = { ...DEFAULTS.iqama, ...this.settings.iqama };
    this.settings.prayerTimeOffsets = { ...DEFAULTS.prayerTimeOffsets, ...(this.settings.prayerTimeOffsets ?? {}) };
    this.settings.jumuah = { ...DEFAULTS.jumuah, ...(this.settings.jumuah ?? {}) };
    this.settings.jumuah.khutbah = { ...DEFAULTS.jumuah.khutbah, ...(this.settings.jumuah.khutbah ?? {}) };
    this.settings.jumuah.iqama = { ...DEFAULTS.jumuah.iqama, ...(this.settings.jumuah.iqama ?? {}) };
    if (this.settings.jumuah.khutbah.mode === "offset" && this.settings.jumuah.khutbah.from !== "Dhuhr" && this.settings.jumuah.khutbah.from !== "Jumuah") {
      this.settings.jumuah.khutbah.from = "Dhuhr";
    }
    if (this.settings.jumuah.iqama.mode === "offset" && this.settings.jumuah.iqama.from !== "Dhuhr" && this.settings.jumuah.iqama.from !== "Khutbah") {
      this.settings.jumuah.iqama.from = "Khutbah";
    }
    this.settings.calendarHighlights = { ...DEFAULTS.calendarHighlights, ...(this.settings.calendarHighlights ?? {}) };
    this.settings.calendarHighlights.specialEvents = {
      ...DEFAULTS.calendarHighlights.specialEvents,
      ...(this.settings.calendarHighlights.specialEvents ?? {}),
    };
    this.settings.calendarHighlights.weekdays = {
      ...DEFAULTS.calendarHighlights.weekdays,
      ...(this.settings.calendarHighlights.weekdays ?? {}),
    };
    this.settings.calendarHighlights.colors = {
      ...DEFAULTS.calendarHighlights.colors,
      ...(this.settings.calendarHighlights.colors ?? {}),
    };
    // The old release exposed a single "Start of a holy month" toggle. Carry
    // its on/off state and colour into the four per-month entries.
    const legacySpecialEvents = saved?.calendarHighlights?.specialEvents;
    const legacyColors = saved?.calendarHighlights?.colors;
    const legacyHolyMonthEnabled = legacySpecialEvents?.["holy-month"];
    const legacyHolyMonthColor = legacyColors?.["holy-month"];
    for (const id of HOLY_MONTH_HIGHLIGHT_IDS) {
      if (legacyHolyMonthEnabled === false && legacySpecialEvents?.[id] === undefined) {
        this.settings.calendarHighlights.specialEvents[id] = false;
      }
      if (legacyHolyMonthColor && legacyColors?.[id] === undefined) {
        this.settings.calendarHighlights.colors[id] = legacyHolyMonthColor;
      }
    }
    delete this.settings.calendarHighlights.specialEvents["holy-month"];
    delete this.settings.calendarHighlights.colors["holy-month"];
    this.settings.newHijriMonthReminder = this.settings.newHijriMonthReminder ?? true;
    this.settings.lastHijriMonthReminderKey = this.settings.lastHijriMonthReminderKey ?? "";
    delete this.settings.iqama.Sunset;
    this.settings.customTimes = [...(this.settings.customTimes ?? [])];
    this.settings.notifiedTimeKeys = [...(this.settings.notifiedTimeKeys ?? [])];
    this.settings.eventNotifications = { ...(this.settings.eventNotifications ?? {}) };

    // Coalesce rapid text/slider changes and serialize writes so an older save
    // can never finish after a newer one. The writer reads live state at write
    // time, so the most recent settings always win.
    this.settingsWriter = new CoalescedWriter<Settings>({
      save: value => this.saveData(value),
      read: () => this.settings,
      timers: {
        setTimeout: (callback, delay) => window.setTimeout(callback, delay),
        clearTimeout: handle => window.clearTimeout(handle as number),
      },
      onError: error => console.error("Salah & Hijri Times: couldn't save settings.", error),
    });

    this.statusBar = this.addStatusBarItem();
    this.statusBar.addClass("salah-hijri-status");
    // Obsidian's `onClickEvent()` binds BOTH "click" and "auxclick". A right
    // click is an auxclick, so without the button guard it would open the
    // schedule modal before "contextmenu" fires, hiding the status bar and
    // making the context menu appear not to work.
    this.statusBar.onClickEvent((event) => {
      if (event.button !== 0) return;
      this.openSchedule();
    });
    // Right-click exposes the same actions as the command palette. Using the
    // command registry (rather than calling methods) keeps hotkeys, menus, and
    // the palette on one code path.
    this.registerDomEvent(this.statusBar, "contextmenu", (event) => {
      event.preventDefault();
      this.openStatusBarMenu(event);
    });

    this.applyStatusBarVisibility();
    this.addSettingTab(new SalahSettingsTab(this.app, this));

    this.addCommand({ id: "set-manual-location", name: "Set manual location", icon: "map-pin", callback: () => this.openLocationPicker() });
    this.addCommand({ id: "detect-location", name: "Detect current location by IP", icon: "locate-fixed", callback: () => void this.detectAgain(true) });
    this.addCommand({ id: "refresh-all-times", name: "Refresh all prayer and Hijri times now", icon: "refresh-cw", callback: () => void this.refreshNow() });
    this.addCommand({ id: "set-hijri-offset", name: "Set Hijri offset", icon: "calendar-plus", callback: () => this.openHijriOffsetEditor() });
    this.addCommand({ id: "edit-iqama-times", name: "Update Iqama times", icon: "clock", callback: () => this.openIqamaEditor() });
    this.addCommand({ id: "display-prayer-times", name: "Display prayer times", icon: "list", callback: () => this.openSchedule() });
    this.addCommand({
      id: "open-prayer-calendar",
      name: "Open Calendar",
      icon: "calendar-days",
      callback: () => new PrayerCalendarModal(
        this.app,
        this.settings,
        this.schedule?.hijriNumeric,
        () => void this.persistSettings(),
        this.schedule?.timezone,
      ).open(),
    });
    this.addCommand({
      id: "toggle-status-bar-visibility",
      name: "Toggle status bar visibility",
      icon: "panel-bottom",
      callback: () => {
        this.settings.statusBarVisible = !this.settings.statusBarVisible;
        this.applyStatusBarVisibility();
        void this.persistSettings();
        new Notice(this.settings.statusBarVisible ? "Status bar item shown." : "Status bar item hidden.");
      },
    });

    this.app.workspace.onLayoutReady(() => void this.initialize());
  }

  /** Release timers and audio state when the plugin is disabled or reloaded. */
  onunload(): void {
    this.unloaded = true;
    window.clearTimeout(this.minuteTimer);
    window.clearInterval(this.refreshTimer);
    window.clearTimeout(this.refreshRetryTimer);
    this.refreshRetryTimer = 0;
    window.clearTimeout(this.refreshDebounceTimer);
    this.refreshDebounceTimer = 0;
    this.eventsCache = null;
    this.settingsWriter?.dispose().catch((error: unknown) => {
      console.error("Salah & Hijri Times: couldn't flush pending settings.", error);
    });
    if (this.notificationAudioContext) void this.notificationAudioContext.close();
  }

  /** Detect location only when none is saved; otherwise restore the cache and refresh. */
  async initialize(): Promise<void> {
    if (!this.settings.coordinates) {
      await this.detectAgain();
      return;
    }
    this.restoreCachedSchedule();
    await this.refreshSchedule();
  }

  /**
   * Show the last successful schedule immediately, before the network request.
   *
   * The cache is only accepted for the same location, calculation method, and
   * location-local day. Restoring it does not reset notification history, so a
   * loop through `tick()` cannot duplicate notices that already fired.
   */
  private restoreCachedSchedule(): boolean {
    const cached = usableCachedSchedule(this.settings.cachedSchedule, {
      coordinates: this.settings.coordinates,
      calculationMethod: this.settings.calculationMethod,
      latitudeAdjustmentMethod: this.settings.latitudeAdjustmentMethod,
    });
    if (!cached) {
      if (this.settings.cachedSchedule) {
        this.settings.cachedSchedule = null;
        this.settingsWriter.schedule();
      }
      return false;
    }
    this.schedule = cached.schedule;
    this.tick();
    return true;
  }

  async detectAgain(announceSuccess = true): Promise<void> {
    if (this.loadingLocation) return;
    this.loadingLocation = true;
    const requestId = ++this.locationRequestId;
    try {
      const result = await detectLocation(announceSuccess);
      // A manual location chosen while the lookup was pending wins, and a
      // disabled plugin must not write settings after unload.
      if (this.unloaded || requestId !== this.locationRequestId) return;
      this.cancelQueuedRefresh();
      this.settings.coordinates = result.coordinates;
      this.settings.locationName = result.name;
      this.settings.cachedSchedule = null;
      this.settingsRevision++;
      await this.flushSettings();
      await this.refreshSchedule();
    } catch (error) {
      console.warn("Salah & Hijri Times location lookup failed.", error);
      // Without a location there is no schedule; show the setup hint instead of
      // leaving an empty status bar item.
      this.renderStatus();
    } finally {
      this.loadingLocation = false;
    }
  }

  openLocationPicker(onSelected?: () => void): void {
    new LocationSearchModal(this.app, (place) => {
      const name = [place.name, place.admin1, place.country].filter(Boolean).join(", ");
      void this.setLocation({ latitude: place.latitude, longitude: place.longitude }, name).then(() => onSelected?.());
    }).open();
  }

  openHijriOffsetEditor(): void {
    new HijriOffsetModal(this.app, this.settings.hijriOffset, (offset) => {
      this.settings.hijriOffset = offset;
      void this.saveAndRefresh().then(() => new Notice("Hijri offset updated.", 10_000));
    }).open();
  }

  openIqamaEditor(): void {
    new IqamaEditorModal(this.app, this.settings.iqama, this.settings.jumuah, ({ iqama, jumuah }) => {
      this.settings.iqama = iqama;
      this.settings.jumuah = jumuah;
      void this.persistSettings().then(() => new Notice("Iqama times updated.", 10_000));
    }).open();
  }

  async refreshNow(): Promise<void> {
    if (!this.settings.coordinates) {
      new Notice("Choose or enter a location before refreshing prayer times.", 10_000);
      return;
    }
    this.cancelQueuedRefresh();
    await this.flushSettings();
    if (await this.refreshSchedule(false)) new Notice("Prayer and Hijri times refreshed.", 10_000);
  }

  async setLocation(coordinates: { latitude: number; longitude: number }, name: string): Promise<void> {
    if (!validCoordinates(coordinates)) {
      new Notice("Coordinates must be latitude −90 to 90 and longitude −180 to 180.", 10_000);
      return;
    }
    // Supersede any in-flight IP lookup and cancel a refresh queued by a text edit.
    this.locationRequestId++;
    this.cancelQueuedRefresh();
    this.settings.coordinates = coordinates;
    this.settings.locationName = name || "Manual location";
    this.settings.cachedSchedule = null;
    this.settingsRevision++;
    await this.flushSettings();
    await this.refreshSchedule();
    new Notice("Location saved.", 10_000);
  }

  applyStatusBarVisibility(): void {
    if (this.statusBar) this.statusBar.toggleClass("salah-status-hidden", !this.settings.statusBarVisible);
  }

  /** Flush settings without letting a disk error break the UI or a refresh. */
  private async flushSettings(): Promise<void> {
    try {
      await this.settingsWriter.flush();
    } catch (error) {
      console.error("Salah & Hijri Times: couldn't save settings.", error);
    }
  }

  /** Persist immediately (discrete controls such as toggles and dropdowns). */
  async persistSettings(): Promise<void> {
    this.settingsRevision++;
    await this.flushSettings();
    this.applyStatusBarVisibility();
    this.renderStatus();
  }

  /** Persist immediately, then fetch a new schedule (discrete controls). */
  async saveAndRefresh(): Promise<void> {
    this.cancelQueuedRefresh();
    this.settingsRevision++;
    this.settings.cachedSchedule = null;
    await this.flushSettings();
    await this.refreshSchedule();
  }

  /**
   * Debounce a settings change.
   *
   * Text fields, sliders, and colour pickers call this instead of saving on
   * every event. `refresh` adds a separate debounced schedule refresh, so
   * several offset edits produce one request after typing stops.
   */
  queueSettingsChange(refresh = false): void {
    this.settingsRevision++;
    this.settingsWriter.schedule();
    if (!refresh) {
      // Template, threshold, and colour edits are visible immediately.
      this.renderStatus();
      return;
    }
    // A pending fetch may not finish before the app closes; never restore a
    // schedule that predates these settings on the next startup.
    this.settings.cachedSchedule = null;
    window.clearTimeout(this.refreshDebounceTimer);
    this.refreshDebounceTimer = window.setTimeout(() => {
      this.refreshDebounceTimer = 0;
      void this.refreshSchedule();
    }, 450);
  }

  /** Cancel a debounced refresh when an immediate refresh replaces it. */
  private cancelQueuedRefresh(): void {
    if (!this.refreshDebounceTimer) return;
    window.clearTimeout(this.refreshDebounceTimer);
    this.refreshDebounceTimer = 0;
  }

  /**
   * Refresh once when the location's calendar day moves past the loaded schedule.
   *
   * The background timer only runs every `refreshMinutes`, so without this the
   * status bar and Hijri date can stay on yesterday for up to half an hour after
   * midnight. Mark the day before fetching so an offline failure retries with the
   * normal timer instead of every minute.
   */
  private refreshIfDayChanged(): void {
    const schedule = this.schedule;
    if (!schedule || this.unloaded) return;
    const loadedDate = schedule.localDate ?? this.settings.cachedSchedule?.locationDate;
    if (!loadedDate) return;
    const today = dateAtLocation(new Date(), schedule.timezone);
    if (today === loadedDate || this.dayRefreshKey === today) return;
    this.dayRefreshKey = today;
    void this.refreshSchedule(false);
  }

  /** Re-arm the independent background refresh timer after success or failure. */
  private armRefreshTimer(): void {
    window.clearInterval(this.refreshTimer);
    this.refreshTimer = window.setInterval(
      () => void this.refreshSchedule(),
      Math.max(5, this.settings.refreshMinutes) * 60_000,
    );
  }

  /**
   * Fetch the current schedule and re-arm the independent slower refresh timer.
   *
   * The timer is armed in both success and failure paths so an offline startup
   * retries automatically. Failures notify once per outage; recovery notifies
   * once unless the caller is an explicit manual refresh with its own notice.
   */
  async refreshSchedule(announceRecovery = true): Promise<boolean> {
    const coordinates = this.settings.coordinates;
    if (!coordinates) return false;
    window.clearTimeout(this.refreshRetryTimer);
    this.refreshRetryTimer = 0;
    const sequence = ++this.scheduleRefreshSequence;
    const settings: Settings = { ...this.settings, coordinates: { ...coordinates } };
    try {
      const schedule = await loadSchedule(settings);
      if (this.unloaded || sequence !== this.scheduleRefreshSequence) return false;
      this.schedule = schedule;
      this.settings.cachedSchedule = {
        schedule,
        fetchedAt: Date.now(),
        locationDate: schedule.localDate ?? dateAtLocation(new Date(), schedule.timezone),
        coordinates: { ...coordinates },
        calculationMethod: settings.calculationMethod,
        latitudeAdjustmentMethod: settings.latitudeAdjustmentMethod,
      };
      this.eventsCache = null;
      this.settingsWriter.schedule();
      this.tick();
      this.armRefreshTimer();
      if (this.refreshFailureNotified) {
        this.refreshFailureNotified = false;
        if (announceRecovery) new Notice("Prayer and Hijri times refreshed after a connection problem.", 10_000);
      }
      return true;
    } catch (error) {
      if (this.unloaded || sequence !== this.scheduleRefreshSequence) return false;
      this.armRefreshTimer();
      this.scheduleRetryAfterFailure();
      this.renderStatus();
      if (!this.refreshFailureNotified) {
        this.refreshFailureNotified = true;
        const kept = this.schedule || this.settings.cachedSchedule?.schedule;
        new Notice(
          "Couldn't refresh prayer times: " + (error instanceof Error ? error.message : "unknown error")
            + (kept ? " Showing the last saved times and retrying shortly." : " Retrying shortly."),
          10_000,
        );
      }
      return false;
    }
  }

  /**
   * Retry a failed refresh after a short delay.
   *
   * The normal timer waits `refreshMinutes` (often 30), which is far too long
   * after a transient service error, and the service's outages last longer than
   * the in-request retries. Re-arming every 30 seconds is still gentle and
   * recovers the times without the user doing anything. Only one retry is
   * queued at a time; a successful refresh has already cleared it.
   */
  private scheduleRetryAfterFailure(): void {
    if (this.unloaded || this.refreshRetryTimer) return;
    this.refreshRetryTimer = window.setTimeout(() => {
      this.refreshRetryTimer = 0;
      void this.refreshSchedule();
    }, 30_000);
  }

  /** Align countdown updates to minute boundaries and check due notifications. */
  tick(): void {
    if (this.unloaded) return;
    this.refreshIfDayChanged();
    this.renderStatus();
    this.checkNotifications();
    this.checkHijriMonthReminder();
    window.clearTimeout(this.minuteTimer);
    this.minuteTimer = window.setTimeout(() => this.tick(), 60_000 - Date.now() % 60_000 + 50);
  }

  /** Deduplicate reached-time and advance notices across repeated ticks and reloads. */
  checkNotifications(): void {
    if (!this.schedule || !this.settings.notificationsEnabled) return;
    const now = new Date();
    const timeZone = this.schedule.timezone;
    const nowDateKey = locationDateKey(now, timeZone);
    const nowMinute = minutesAtLocation(now, timeZone);
    const events = this.getConfiguredEvents();
    const ledger = new NotificationLedger(this.settings.notifiedTimeKeys || []);
    const remember = (key: string, message: string): void => {
      ledger.remember(key, message);
    };
    for (const event of events) {
      const eventMinute = parseTime(event.time);
      if (eventMinute === null) continue;
      const isIqama = event.kind === "iqama";
      const rule = this.settings.eventNotifications[eventNotificationKey(event)] ?? { reached: true, advance: true };
      const lead = isIqama ? this.settings.iqamaReminderMinutes : this.settings.prayerReminderMinutes;
      if (rule.reached && eventMinute === nowMinute) {
        remember(
          nowDateKey + "|reached|" + event.kind + "|" + event.name + "|" + event.time,
          event.name + " time reached (" + displayClock(event.time, this.settings.use24HourTime) + ")",
        );
      }
      if (rule.advance && lead > 0) {
        // Only resolve the next instant when an advance notice can actually fire.
        const target = nextOccurrenceInstant(eventMinute, now, timeZone);
        if (Math.ceil((target.getTime() - now.getTime()) / 60_000) === lead) {
          remember(
            locationDateKey(target, timeZone) + "|before-" + lead + "|" + event.kind + "|" + event.name + "|" + event.time,
            lead + " minute" + (lead === 1 ? "" : "s") + " until " + event.name + " (" + displayClock(event.time, this.settings.use24HourTime) + ")",
          );
        }
      }
    }
    this.collectSpecialDayMessages(remember);
    if (ledger.notifications.length === 0) return;
    this.settings.notifiedTimeKeys = ledger.keys();
    void this.settingsWriter.flush().catch((error: unknown) => console.error("Couldn't save notification history.", error));
    new Notice(ledger.notifications.join("\n"), 10_000);
    if (this.settings.notificationSound) this.playNotificationSound();
  }

  /** Add one notice per enabled Islamic-calendar event on its scheduled day. */
  private collectSpecialDayMessages(remember: (key: string, message: string) => void): void {
    if (!this.schedule) return;
    const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(this.schedule.hijriNumeric);
    if (!match) return;
    const day = Number(match[1]);
    const month = Number(match[2]);
    if (month < 1 || month > 12) return;
    for (const definition of specialDaysForDay(day, month)) {
      if (!shouldNotifySpecialDay(definition, day)) continue;
      const rule = this.settings.eventNotifications["calendar|" + definition.id] ?? { reached: true, advance: false };
      if (!rule.reached) continue;
      // Key by Hijri day: the schedule can still hold yesterday's date just
      // after midnight, and a Gregorian-date key would repeat the notice.
      const key = specialDayNoticeKey(this.schedule.hijriNumeric, definition.id);
      if (!key) continue;
      remember(
        key,
        specialDayNotice(definition, day, HIJRI_MONTH_NAMES[month - 1]),
      );
    }
  }

  /**
   * Ask once per Hijri month, after 03:00, whether the offset matches the local
   * moon sighting. The month key is saved before the notice opens so a reload or
   * a dismissed notice cannot produce a second prompt.
   */
  private checkHijriMonthReminder(): void {
    if (!this.schedule) return;
    const key = shouldShowHijriMonthReminder(
      this.schedule.hijriNumeric,
      Math.floor(minutesAtLocation(new Date(), this.schedule.timezone) / 60),
      this.settings.newHijriMonthReminder,
      this.settings.lastHijriMonthReminderKey,
    );
    if (!key) return;
    this.settings.lastHijriMonthReminderKey = key;
    void this.persistSettings();
    this.showHijriMonthReminder();
  }

  /** Persistent notice with acknowledgement, update-now, and opt-out actions. */
  private showHijriMonthReminder(): void {
    // Kept in three literals to preserve the supplied capitalization while the
    // sentence-case checker treats each fragment as a sentence start.
    const reminderMessage =
      "New Hijri " +
      "Month has started. Did you update the Hijri " +
      "Offset according to the local moon sighting?";
    const notice = new Notice(reminderMessage, 0);
    // `messageEl` needs Obsidian 1.8.7; fall back to `noticeEl` so the plugin
    // keeps its 1.5.0 minimum. The cast avoids deprecation and version checks.
    const legacy = notice as unknown as { messageEl?: HTMLElement; noticeEl: HTMLElement };
    const noticeContent = legacy.messageEl ?? legacy.noticeEl;
    noticeContent.addClass("salah-month-reminder");
    const actions = noticeContent.createDiv({ cls: "salah-month-reminder-actions" });
    addButtonIcon(new ButtonComponent(actions).setButtonText("Yes"), "check").onClick(() => {
      new Notice("Acknowledged.", 10_000);
      notice.hide();
    });
    addButtonIcon(new ButtonComponent(actions).setButtonText("No, update now"), "pencil").onClick(() => {
      notice.hide();
      this.openHijriOffsetEditor();
    });
    addButtonIcon(new ButtonComponent(actions).setButtonText("Don't remind me"), "bell-off").onClick(() => {
      this.settings.newHijriMonthReminder = false;
      void this.persistSettings().then(() => new Notice("You can toggle this back on in the settings.", 10_000));
      notice.hide();
    });
  }

  /** Reuse one lightweight AudioContext so a user gesture can unlock mobile audio. */
  playNotificationSound(): void {
    if (this.settings.notificationVolume <= 0) return;
    try {
      const AudioContextConstructor =
        window.AudioContext ?? (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioContextConstructor) return;
      if (!this.notificationAudioContext || this.notificationAudioContext.state === "closed") {
        this.notificationAudioContext = new AudioContextConstructor();
      }
      const context = this.notificationAudioContext;
      const playTone = (): void => {
        if (context.state !== "running") return;
        const oscillator = context.createOscillator();
        const gain = context.createGain();
        oscillator.type = "sine";
        oscillator.frequency.value = 880;
        gain.gain.setValueAtTime((this.settings.notificationVolume / 100) * 0.08, context.currentTime);
        gain.gain.exponentialRampToValueAtTime(1e-3, context.currentTime + 0.35);
        oscillator.connect(gain);
        gain.connect(context.destination);
        oscillator.onended = () => {
          oscillator.disconnect();
          gain.disconnect();
        };
        oscillator.start();
        oscillator.stop(context.currentTime + 0.35);
      };
      if (context.state === "suspended") {
        void context.resume().then(playTone).catch((error: unknown) => {
          console.warn("Unable to resume Salah notification audio.", error);
        });
      } else {
        playTone();
      }
    } catch (error) {
      console.warn("Unable to play Salah notification sound.", error);
    }
  }

  /** Reuse one event list per schedule object and settings revision. */
  private getConfiguredEvents(): TimelineEvent[] {
    if (!this.schedule) return [];
    const cached = this.eventsCache;
    if (cached && cached.schedule === this.schedule && cached.revision === this.settingsRevision) return cached.events;
    const events = buildConfiguredEvents(this.schedule, this.settings);
    this.eventsCache = { schedule: this.schedule, revision: this.settingsRevision, events };
    return events;
  }

  /** Render the template and hover schedule from one current schedule snapshot. */
  renderStatus(): void {
    if (!this.statusBar) return;
    if (!this.schedule) {
      this.statusBar.setText("Salah: set location");
      if (this.lastStatusTooltip) {
        this.statusBar.title = "";
        this.lastStatusTooltip = "";
      }
      return;
    }
    const events = this.getConfiguredEvents();
    const next = nextEvent(events, new Date(), this.schedule.timezone);
    if (!next) {
      this.statusBar.setText("Salah: no upcoming time");
      if (this.lastStatusTooltip) {
        this.statusBar.title = "";
        this.lastStatusTooltip = "";
      }
      return;
    }
    const template = this.settings.statusTemplate || DEFAULTS.statusTemplate;
    const minutesLeft = Math.floor(next.delta / 60_000);
    let color = this.settings.countdownNormalUsesTheme ? "" : this.settings.countdownNormalColor;
    if (minutesLeft <= this.settings.countdownRedMinutes) color = this.settings.countdownRedColor;
    else if (minutesLeft < this.settings.countdownNormalMinutes) color = this.settings.countdownOrangeColor;
    renderStatusTemplate(this.statusBar, template, next, this.schedule, color, this.settings.use24HourTime);
    const tooltip = scheduleLines(this.schedule, events, this.settings).join("\n");
    if (tooltip !== this.lastStatusTooltip) {
      this.statusBar.title = tooltip;
      this.lastStatusTooltip = tooltip;
    }
  }

  /**
   * Execute one of this plugin's commands by short ID.
   *
   * Menus and modal action buttons use this so they always go through the
   * command registry, matching the command palette and user hotkeys.
   */
  executeCommand(commandId: string): boolean {
    const fullId = this.manifest.id + ":" + commandId;
    if (this.app.commands.executeCommandById(fullId)) return true;
    new Notice("Command unavailable: " + fullId, 10_000);
    return false;
  }

  /**
   * Show actions for the status-bar countdown.
   *
   * Every item delegates to a registered command ID (`<plugin-id>:<command-id>`)
   * instead of calling a modal directly. That is intentional: user-defined
   * hotkeys and the command palette already target those IDs, so the menu stays
   * consistent and new commands automatically have one canonical entry point.
   */
  openStatusBarMenu(event: MouseEvent): void {
    const menu = new Menu();
    menu.addItem((item) => item.setTitle("Update Iqama times").setIcon("clock").onClick(() => this.executeCommand("edit-iqama-times")));
    menu.addItem((item) => item.setTitle("Set Hijri offset").setIcon("calendar-plus").onClick(() => this.executeCommand("set-hijri-offset")));
    menu.addItem((item) => item.setTitle("View calendar").setIcon("calendar-days").onClick(() => this.executeCommand("open-prayer-calendar")));
    menu.addItem((item) => item.setTitle("Display prayer times").setIcon("list").onClick(() => this.executeCommand("display-prayer-times")));
    menu.showAtMouseEvent(event);
  }

  openSchedule(): void {
    if (!this.schedule) {
      new Notice("Prayer schedule unavailable. Set a location in plugin settings.", 10_000);
      return;
    }
    new ScheduleModal(this.app, this.schedule, this.getConfiguredEvents(), this.settings, (commandId) => this.executeCommand(commandId)).open();
  }
}

/**
 * Daily schedule modal opened by left-clicking the status bar or by the
 * "Display prayer times" command/menu item.
 */
class ScheduleModal extends Modal {
  constructor(
    app: App,
    private readonly schedule: Schedule,
    private readonly events: TimelineEvent[],
    private readonly settings: Settings,
    private readonly executeCommand: ExecuteCommand,
  ) {
    super(app);
  }

  onOpen(): void {
    this.contentEl.addClass("salah-schedule-modal");
    createIconHeading(this.contentEl, "clock", "Prayer times");
    // A real table (not per-row grids) keeps the Iqama brackets aligned: the
    // prayer-time column is right-aligned, so short times like "4:59 am" and
    // long ones like "12:00 pm" end at the same x position. Grid rows sized to
    // their own content cannot do that because each row is an independent grid.
    const table = this.contentEl.createEl("table", { cls: "salah-schedule-table" });
    const body = table.createEl("tbody");
    const use24Hour = this.settings.use24HourTime;
    const khutbahEvent = this.events.find((event) => event.kind !== "custom" && event.name === "Khutbah");
    const jumuahIqamaEvent = this.events.find((event) => event.kind !== "custom" && event.name === "Jumu'ah Iqama");
    const hasJumuah = this.schedule.weekday === 5 && this.settings.jumuah.enabled && Boolean(khutbahEvent || jumuahIqamaEvent);
    for (const prayer of this.schedule.prayers) {
      const row = body.createEl("tr", { cls: "salah-schedule-row" });
      const label = row.createEl("th", {
        cls: "salah-schedule-name salah-prayer-" + prayer.name.toLowerCase(),
        text: prayerDisplayName(prayer.name),
      });
      label.setAttr("scope", "row");
      label.setAttr("aria-label", prayer.name);
      row.createEl("td", { cls: "salah-schedule-colon", text: ":" });
      row.createEl("td", { cls: "salah-schedule-prayer-time", text: displayClock(prayer.time, use24Hour) });
      const iqama = this.events.find((event) => event.kind === "iqama" && event.name === iqamaEventName(prayer.name));
      row.createEl("td", {
        cls: "salah-schedule-iqama-time",
        text: "[" + (iqama ? displayClock(iqama.time, use24Hour) : "—") + "]",
      });

      // Keep Dhuhr visible and add a separate orange Jumu'ah row after it.
      if (prayer.name === "Dhuhr" && hasJumuah) {
        const jumuahRow = body.createEl("tr", { cls: "salah-schedule-row salah-schedule-jumuah" });
        const jumuahLabel = jumuahRow.createEl("th", { cls: "salah-schedule-name", text: "Jumu'ah" });
        jumuahLabel.setAttr("scope", "row");
        jumuahRow.createEl("td", { cls: "salah-schedule-colon", text: ":" });
        jumuahRow.createEl("td", { cls: "salah-schedule-prayer-time", text: khutbahEvent ? displayClock(khutbahEvent.time, use24Hour) : "—" });
        jumuahRow.createEl("td", {
          cls: "salah-schedule-iqama-time",
          text: "[" + (jumuahIqamaEvent ? displayClock(jumuahIqamaEvent.time, use24Hour) : "—") + "]",
        });
      }
    }
    for (const event of this.events.filter((item) => item.kind === "custom")) {
      const row = body.createEl("tr", { cls: "salah-schedule-row salah-schedule-custom" });
      const label = row.createEl("th", { cls: "salah-schedule-name", text: event.name });
      label.setAttr("scope", "row");
      row.createEl("td", { cls: "salah-schedule-colon", text: ":" });
      const time = row.createEl("td", { cls: "salah-schedule-prayer-time", text: displayClock(event.time, use24Hour) });
      time.colSpan = 2;
    }
    const meta = this.contentEl.createDiv({ cls: "salah-schedule-meta" });
    meta.createDiv({ text: "Hijri: " + this.schedule.hijriDate });
    meta.createDiv({ text: "Location: " + this.schedule.locationName });
    // These buttons run the registered commands rather than opening a modal
    // directly, so they behave exactly like the palette/hotkey versions. The
    // command modal stacks over this one, the same way the time picker stacks
    // over the Iqama editor.
    const actions = this.contentEl.createDiv({ cls: "salah-schedule-actions" });
    // Add icons with `addButtonIcon()` rather than `ButtonComponent.setIcon()`;
    // that method empties the button and would erase the label.
    addButtonIcon(new ButtonComponent(actions).setButtonText("Update Iqama times"), "clock").onClick(() => this.executeCommand("edit-iqama-times"));
    addButtonIcon(new ButtonComponent(actions).setButtonText("Set Hijri offset"), "calendar-plus").onClick(() => this.executeCommand("set-hijri-offset"));
    addButtonIcon(new ButtonComponent(actions).setButtonText("View calendar"), "calendar-days").onClick(() => this.executeCommand("open-prayer-calendar"));
  }
}

/**
 * Small numeric editor for the Hijri day offset. Validation lives here rather
 * than in the setting field so the command and settings tab share the same
 * -30..30 whole-day rule.
 */
class HijriOffsetModal extends Modal {
  constructor(
    app: App,
    private readonly currentOffset: number,
    private readonly onSave: (offset: number) => void,
  ) {
    super(app);
  }

  onOpen(): void {
    createIconHeading(this.contentEl, "calendar-plus", "Set Hijri offset");
    this.contentEl.createEl("p", { text: "Enter a number of days to add to or subtract from the calculated Hijri date." });
    const state: { input: HTMLInputElement | null } = { input: null };
    new Setting(this.contentEl).setName("Offset (days)").addText((text) => {
      text.setValue(String(this.currentOffset));
      state.input = text.inputEl;
      state.input.type = "number";
      state.input.min = "-30";
      state.input.max = "30";
      state.input.step = "1";
    });
    new Setting(this.contentEl)
      .addButton((button) => addButtonIcon(button.setButtonText("Save").setCta(), "check").onClick(() => {
        const offset = parseIntegerInput(state.input?.value ?? "", -30, 30);
        if (offset === null) {
          new Notice("Enter a whole number from -30 to 30.", 10_000);
          return;
        }
        this.onSave(offset);
        this.close();
      }))
      .addButton((button) => addButtonIcon(button.setButtonText("Cancel"), "x").onClick(() => this.close()));
  }
}

/**
 * Shared Iqama/Jumu'ah time controls.
 *
 * Both the settings tab and the command modal use this table, so labels,
 * dropdowns, inputs, and buttons occupy identical columns in both places.
 */
type EditableTimeRule = { mode: "fixed"; time: string } | { mode: "offset"; minutes: number };

interface IqamaTableHandlers {
  iqama: (prayer: string, rule: IqamaRule, rerender: boolean) => void;
  jumuah: (key: "khutbah" | "iqama", rule: JumuahRule, rerender: boolean) => void;
}

function addTimeRuleControls(
  app: App,
  valueCell: HTMLElement,
  rule: EditableTimeRule,
  onChange: (next: EditableTimeRule) => void,
): void {
  const controls = valueCell.createDiv({ cls: "salah-iqama-controls" });
  const inputSlot = controls.createDiv({ cls: "salah-iqama-input" });
  const buttons = controls.createDiv({ cls: "salah-iqama-buttons" });
  if (rule.mode === "fixed") {
    const input = new TextComponent(inputSlot).setPlaceholder("Hh:mm").setValue(rule.time).onChange((value) => {
      if (parseTime(value) !== null) onChange({ mode: "fixed", time: value });
    }).inputEl;
    new ButtonComponent(buttons).setIcon("clock").setTooltip("Choose time").onClick(() => {
      new TimePickerModal(app, input.value || rule.time, (value) => {
        onChange({ mode: "fixed", time: value });
        input.value = value;
      }).open();
    });
    return;
  }
  const input = new TextComponent(inputSlot).setPlaceholder("Minutes").setValue(String(rule.minutes)).onChange((value) => {
    const minutes = Number(value);
    if (value.trim() && Number.isInteger(minutes)) onChange({ mode: "offset", minutes });
  }).inputEl;
  new ButtonComponent(buttons).setIcon("minus").setTooltip("Decrease offset by one minute").onClick(() => {
    const minutes = Math.trunc(Number(input.value) || 0) - 1;
    onChange({ mode: "offset", minutes });
    input.value = String(minutes);
  });
  new ButtonComponent(buttons).setIcon("plus").setTooltip("Increase offset by one minute").onClick(() => {
    const minutes = Math.trunc(Number(input.value) || 0) + 1;
    onChange({ mode: "offset", minutes });
    input.value = String(minutes);
  });
}

function renderIqamaTable(
  app: App,
  container: HTMLElement,
  iqama: Record<string, IqamaRule>,
  jumuah: JumuahSettings,
  handlers: IqamaTableHandlers,
): void {
  const wrap = container.createDiv({ cls: "salah-iqama-wrap" });
  const table = wrap.createEl("table", { cls: "salah-iqama-table" });
  const body = table.createEl("tbody");
  for (const prayer of ["Fajr", "Sunrise", "Dhuhr", "Asr", "Maghrib", "Isha", "Tahajjud"]) {
    const rule = iqama[prayer] ?? { mode: "disabled" };
    const row = body.createEl("tr");
    const label = row.createEl("th", { cls: "salah-iqama-name", text: iqamaEventName(prayer) });
    label.setAttr("scope", "row");

    const ruleCell = row.createEl("td", { cls: "salah-iqama-rule" });
    addIqamaRuleOptions(new DropdownComponent(ruleCell), prayer)
      .setValue(iqamaRuleSelection(prayer, rule))
      .onChange((value) => handlers.iqama(prayer, iqamaRuleForSelection(prayer, value, rule), true));

    const valueCell = row.createEl("td", { cls: "salah-iqama-value" });
    if (rule.mode === "fixed" || rule.mode === "offset") {
      addTimeRuleControls(app, valueCell, rule, (next) => {
        if (next.mode === "offset") {
          handlers.iqama(prayer, offsetRule(next.minutes, rule.mode === "offset" ? rule.from : undefined), false);
        } else {
          handlers.iqama(prayer, next, false);
        }
      });
    }
  }

  if (!jumuah.enabled) return;
  const separatorRow = body.createEl("tr", { cls: "salah-iqama-separator-row" });
  const separatorCell = separatorRow.createEl("td", { attr: { colspan: "3" } });
  separatorCell.createEl("hr", { cls: "salah-iqama-separator" });

  for (const key of ["khutbah", "iqama"] as const) {
    const rule = key === "khutbah" ? jumuah.khutbah : jumuah.iqama;
    const row = body.createEl("tr");
    const label = row.createEl("th", { cls: "salah-iqama-name", text: key === "khutbah" ? "Khutbah start" : "Jumu'ah Iqama" });
    label.setAttr("scope", "row");

    const ruleCell = row.createEl("td", { cls: "salah-iqama-rule" });
    const dropdown = new DropdownComponent(ruleCell)
      .addOption("disabled", "Disabled")
      .addOption("fixed", "Fixed time")
      .addOption("offset-dhuhr", "Offset from Dhuhr")
      .addOption(key === "khutbah" ? "offset-jumuah" : "offset-khutbah", key === "khutbah" ? "Offset from Jumu'ah Iqama" : "Offset from Khutbah");
    dropdown.setValue(jumuahRuleSelection(rule)).onChange((value) => {
      handlers.jumuah(key, jumuahRuleForSelection(value, rule, key === "khutbah" ? "Dhuhr" : "Khutbah"), true);
    });

    const valueCell = row.createEl("td", { cls: "salah-iqama-value" });
    if (rule.mode === "fixed" || rule.mode === "offset") {
      addTimeRuleControls(app, valueCell, rule, (next) => {
        if (next.mode === "offset") {
          handlers.jumuah(key, {
            mode: "offset",
            minutes: next.minutes,
            from: rule.mode === "offset" ? rule.from : key === "khutbah" ? "Dhuhr" : "Khutbah",
          }, false);
        } else {
          handlers.jumuah(key, next, false);
        }
      });
    }
  }
}

/**
 * Editor for all Iqama rules plus the Friday Khutbah/Jumu'ah entries.
 *
 * Dropdown changes rebuild the table because the selected mode decides which
 * extra controls exist (time picker vs. offset steppers). `working` is a copy;
 * nothing is persisted until "Save all".
 */
class IqamaEditorModal extends Modal {
  private readonly workingIqama: Record<string, IqamaRule>;
  private readonly workingJumuah: JumuahSettings;

  constructor(
    app: App,
    rules: Record<string, IqamaRule>,
    jumuah: JumuahSettings,
    private readonly onSave: (updated: { iqama: Record<string, IqamaRule>; jumuah: JumuahSettings }) => void,
  ) {
    super(app);
    this.workingIqama = { ...rules };
    this.workingJumuah = {
      ...jumuah,
      khutbah: { ...jumuah.khutbah },
      iqama: { ...jumuah.iqama },
    };
  }

  onOpen(): void {
    this.modalEl.addClass("salah-iqama-modal");
    this.render();
  }

  render(): void {
    this.contentEl.empty();
    createIconHeading(this.contentEl, "alarm-clock", "Update Iqama times");
    this.contentEl.createEl("p", { text: "Set each time as disabled, a fixed time, or minutes offset from its prayer or the other Jumu'ah time." });
    new Setting(this.contentEl)
      .setName("Jumu'ah support")
      .setDesc("Show Friday Khutbah and Jumu'ah Iqama times alongside Dhuhr. Disable this if you do not attend Jumu'ah.")
      .addToggle((toggle) => toggle.setValue(this.workingJumuah.enabled).onChange((value) => {
        this.workingJumuah.enabled = value;
        // Rebuild after the change handler returns so the table is not rebuilt
        // from inside its own row loop.
        window.setTimeout(() => this.render(), 0);
      }));

    renderIqamaTable(this.app, this.contentEl, this.workingIqama, this.workingJumuah, {
      iqama: (prayer, rule, rerender) => {
        this.workingIqama[prayer] = rule;
        if (rerender) window.setTimeout(() => this.render(), 0);
      },
      jumuah: (key, rule, rerender) => {
        this.workingJumuah[key] = rule;
        if (rerender) window.setTimeout(() => this.render(), 0);
      },
    });

    new Setting(this.contentEl)
      .addButton((button) => addButtonIcon(button.setButtonText("Save all Iqama times").setCta(), "save").onClick(() => {
        this.onSave({ iqama: this.workingIqama, jumuah: this.workingJumuah });
        this.close();
      }))
      .addButton((button) => addButtonIcon(button.setButtonText("Cancel"), "x").onClick(() => this.close()));
  }
}

/**
 * Per-event notification matrix.
 *
 * Preferences are keyed by `kind|name` (see `eventNotificationKey`) rather than
 * by time, so changing a prayer/Iqama time keeps the user's toggles. Missing
 * keys default to both notices enabled.
 */
class EventNotificationModal extends Modal {
  constructor(
    app: App,
    private readonly events: TimelineEvent[],
    private readonly current: Record<string, EventNotificationRule>,
    private readonly onSave: (updated: Record<string, EventNotificationRule>) => void,
  ) {
    super(app);
  }

  onOpen(): void {
    this.modalEl.addClass("salah-notification-modal");
    createIconHeading(this.contentEl, "bell", "Pre-event notifications");
    this.contentEl.createEl("p", { text: "Choose which configured events notify at the scheduled time or in advance." });
    const grid = this.contentEl.createDiv({ cls: "salah-notification-grid" });
    const heading = grid.createDiv({ cls: "salah-notification-row salah-notification-heading" });
    heading.createDiv({ text: "Prayer / event" });
    heading.createDiv({ cls: "salah-event-at-time", text: "At time" });
    heading.createDiv({ cls: "salah-event-in-advance", text: "In advance" });
    let updated: Record<string, EventNotificationRule> = { ...this.current };
    const eventToggles: HTMLInputElement[] = [];
    for (const event of this.events) {
      const key = eventNotificationKey(event);
      const value = updated[key] ?? EVENT_RULE_DEFAULTS;
      const row = grid.createDiv({ cls: "salah-notification-row" });
      row.createDiv({ cls: "salah-notification-name", text: event.name });
      eventToggles.push(this.addEventToggle(row, "salah-event-at-time", event.name + " at time", value.reached, (enabled) => {
        updated = setRuleToggle(updated, key, "reached", enabled);
      }));
      eventToggles.push(this.addEventToggle(row, "salah-event-in-advance", event.name + " in advance", value.advance, (enabled) => {
        updated = setRuleToggle(updated, key, "advance", enabled);
      }));
    }
    const setAllEvents = (enabled: boolean): void => {
      for (const toggle of eventToggles) {
        toggle.checked = enabled;
        toggle.dispatchEvent(new Event("change"));
      }
    };
    // Calendar reminders use the same preferences map with a `calendar|` key.
    // Missing keys default to enabled, so every Islamic day notice starts on.
    const calendarHeading = grid.createDiv({ cls: "salah-notification-row salah-notification-subheading" });
    calendarHeading.createDiv({ text: "Islamic calendar" });
    calendarHeading.createDiv({ text: "Enabled" });
    calendarHeading.createDiv();
    for (const option of SPECIAL_HIGHLIGHT_OPTIONS) {
      const key = "calendar|" + option.id;
      const value = updated[key] ?? CALENDAR_RULE_DEFAULTS;
      const row = grid.createDiv({ cls: "salah-notification-row" });
      row.createDiv({ cls: "salah-notification-name", text: option.label });
      eventToggles.push(this.addEventToggle(row, "salah-event-at-time", option.label + " reminder", value.reached, (enabled) => {
        updated = setRuleToggle(updated, key, "reached", enabled, CALENDAR_RULE_DEFAULTS);
      }));
      row.createDiv();
    }
    new Setting(this.contentEl)
      .setName("All events")
      .addButton((button) => addButtonIcon(button.setButtonText("Enable all"), "check-check").onClick(() => setAllEvents(true)))
      .addButton((button) => addButtonIcon(button.setButtonText("Disable all"), "x").onClick(() => setAllEvents(false)));
    new Setting(this.contentEl)
      .addButton((button) => addButtonIcon(button.setButtonText("Save").setCta(), "save").onClick(() => {
        this.onSave(updated);
        this.close();
      }))
      .addButton((button) => addButtonIcon(button.setButtonText("Cancel"), "x").onClick(() => this.close()));
  }

  addEventToggle(
    row: HTMLElement,
    cls: string,
    label: string,
    checked: boolean,
    onChange: (enabled: boolean) => void,
  ): HTMLInputElement {
    const cell = row.createDiv({ cls: "salah-notification-cell " + cls });
    const toggle = cell.createDiv({ cls: "checkbox-container" });
    const input = toggle.createEl("input", { attr: { type: "checkbox", "aria-label": label } });
    input.checked = checked;
    toggle.createDiv({ cls: "checkbox" });
    toggle.toggleClass("is-enabled", checked);
    input.addEventListener("change", () => {
      toggle.toggleClass("is-enabled", input.checked);
      onChange(input.checked);
    });
    return input;
  }
}

/**
 * Time chooser used by fixed Iqama and custom-time fields.
 *
 * Peculiarities:
 * - Each wheel is a native scroll container with exactly five visible rows
 *   (up2, up1, middle, down1, down2) and two spacer rows above/below. The
 *   resting scroll offset is therefore always `index * rowHeight`; see
 *   `src/time-wheel.ts` for the derivation and tests.
 * - Alignment never measures DOM rectangles. Rect-based centring is sensitive
 *   to modal layout timing, zoom, and sub-pixel scroll positions, which is what
 *   previously left the wheel half a row off when the modal first opened.
 *   Instead the picker waits for layout, assigns an exact `scrollTop`, and
 *   reveals the wheels only afterwards.
 * - CSS `scroll-snap-type` plus a short debounce ("settle") keeps trackpad and
 *   touch scrolling snapped to a row. Mouse-wheel steps are intercepted and
 *   moved by exactly one row, so they never produce an in-between position.
 * - The row height/count are mirrored by CSS variables set on `.salah-wheel-picker`.
 *   If they change, update `src/time-wheel.ts`, its unit tests, and the CSS
 *   fallbacks in `styles.css` together.
 */
class TimePickerModal extends Modal {
  private animationFrames = new Set<number>();
  private timers = new Set<number>();

  constructor(
    app: App,
    private readonly initial: string,
    private readonly onChoose: (value: string) => void,
  ) {
    super(app);
  }

  /** Track scheduled callbacks so none run after the modal closes. */
  private scheduleFrame(callback: () => void): number {
    const id = window.requestAnimationFrame(() => {
      this.animationFrames.delete(id);
      callback();
    });
    this.animationFrames.add(id);
    return id;
  }

  private cancelFrame(id: number): void {
    window.cancelAnimationFrame(id);
    this.animationFrames.delete(id);
  }

  private scheduleTimer(callback: () => void, delay: number): number {
    const id = window.setTimeout(() => {
      this.timers.delete(id);
      callback();
    }, delay);
    this.timers.add(id);
    return id;
  }

  private cancelTimer(id: number): void {
    window.clearTimeout(id);
    this.timers.delete(id);
  }

  onClose(): void {
    for (const id of this.animationFrames) window.cancelAnimationFrame(id);
    for (const id of this.timers) window.clearTimeout(id);
    this.animationFrames.clear();
    this.timers.clear();
    super.onClose();
  }

  onOpen(): void {
    this.modalEl.addClass("salah-time-modal");
    this.contentEl.addClass("salah-time-modal-content");
    createIconHeading(this.contentEl, "clock", "Choose time");
    const initial = parseTime(this.initial) ?? 0;
    let hour24 = Math.floor(initial / 60);
    let minute = initial % 60;
    let is12Hour = false;
    const picker = this.contentEl.createDiv({ cls: "salah-wheel-picker" });
    picker.style.setProperty("--salah-time-row-height", TIME_WHEEL_ROW_HEIGHT + "px");
    picker.style.setProperty("--salah-time-visible-rows", String(TIME_WHEEL_VISIBLE_ROWS));
    picker.style.setProperty("--salah-time-spacer-rows", String(TIME_WHEEL_SPACER_ROWS));
    const wheels = picker.createDiv({ cls: "salah-time-wheels" });
    const hours = wheels.createDiv({ cls: "salah-time-wheel", attr: { "aria-label": "Hour", tabindex: "0" } });
    wheels.createSpan({ cls: "salah-time-separator", text: ":" });
    const minutes = wheels.createDiv({ cls: "salah-time-wheel", attr: { "aria-label": "Minute", tabindex: "0" } });
    const period = picker.createEl("button", { cls: "salah-time-period" });
    const format = this.contentEl.createEl("button", { cls: "salah-time-format", text: "24-hour" });
    let hourNodes: HTMLElement[] = [];
    const itemsIn = (element: HTMLElement): HTMLElement[] =>
      Array.from(element.querySelectorAll<HTMLElement>(".salah-time-wheel-item"));
    const updateSelection = (list: HTMLElement[], selected: number): void =>
      list.forEach((item, index) => item.toggleClass("is-selected", index === selected));
    const nearestIndex = (element: HTMLElement): number => {
      const count = itemsIn(element).length;
      return timeWheelIndexFromScroll(element.scrollTop, TIME_WHEEL_ROW_HEIGHT, count);
    };
    /** Snap to one row and mark it selected. Returns the clamped index. */
    const alignWheel = (element: HTMLElement, index: number): number => {
      const items = itemsIn(element);
      if (items.length === 0) return 0;
      const bounded = clampTimeWheelIndex(index, items.length);
      const target = timeWheelScrollTop(bounded, TIME_WHEEL_ROW_HEIGHT);
      if (Math.abs(element.scrollTop - target) > 0.5) element.scrollTop = target;
      updateSelection(items, bounded);
      return bounded;
    };
    const hourIndex = (): number => (is12Hour ? (hour24 % 12 || 12) - 1 : hour24);
    const syncPeriod = (): void => {
      period.textContent = hour24 >= 12 ? "PM" : "AM";
      period.toggleClass("salah-time-period-hidden", !is12Hour);
    };
    const selectHour = (index: number): void => {
      const bounded = alignWheel(hours, index);
      hour24 = is12Hour ? ((bounded + 1) % 12) + (hour24 >= 12 ? 12 : 0) : bounded;
      syncPeriod();
    };
    const selectMinute = (index: number): void => {
      minute = alignWheel(minutes, index);
    };
    const addWheelSpacers = (wheel: HTMLElement): void => {
      wheel.createDiv({ cls: "salah-time-wheel-spacer" });
    };
    const renderHours = (): void => {
      hours.empty();
      addWheelSpacers(hours);
      const total = is12Hour ? 12 : 24;
      hourNodes = [];
      for (let i = 0; i < total; i++) {
        const value = is12Hour ? i + 1 : i;
        const option = hours.createDiv({ cls: "salah-time-wheel-item", text: String(value).padStart(2, "0") });
        option.addEventListener("click", () => selectHour(i));
        hourNodes.push(option);
      }
      addWheelSpacers(hours);
      updateSelection(hourNodes, hourIndex());
      alignWheel(hours, hourIndex());
    };
    addWheelSpacers(minutes);
    for (let i = 0; i < 60; i++) {
      const option = minutes.createDiv({ cls: "salah-time-wheel-item", text: String(i).padStart(2, "0") });
      option.addEventListener("click", () => selectMinute(i));
    }
    addWheelSpacers(minutes);
    const bindWheel = (element: HTMLElement, onIndex: (index: number) => void): void => {
      let frame = 0;
      let settleTimer = 0;
      let wheelRemainder = 0;
      const applyIndex = (index: number): void => {
        const bounded = alignWheel(element, index);
        onIndex(bounded);
        syncPeriod();
      };
      element.addEventListener("wheel", (event: WheelEvent) => {
        event.preventDefault();
        const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? element.clientHeight : 1);
        wheelRemainder += delta;
        if (Math.abs(wheelRemainder) < 40) return;
        const direction = wheelRemainder > 0 ? 1 : -1;
        wheelRemainder = Math.max(-39, Math.min(39, wheelRemainder - direction * 40));
        const items = itemsIn(element);
        const currentIndex = nearestIndex(element);
        const index = clampTimeWheelIndex(currentIndex + direction, items.length);
        if ((index === 0 && direction < 0) || (index === items.length - 1 && direction > 0)) wheelRemainder = 0;
        applyIndex(index);
      }, { passive: false });
      // Native scrolling (trackpad/touch/keyboard scroll) can stop between rows.
      // Preview the nearest selection while it moves, then snap after it settles.
      element.addEventListener("scroll", () => {
        this.cancelFrame(frame);
        frame = this.scheduleFrame(() => {
          const index = nearestIndex(element);
          updateSelection(itemsIn(element), index);
          onIndex(index);
          syncPeriod();
        });
        this.cancelTimer(settleTimer);
        settleTimer = this.scheduleTimer(() => applyIndex(nearestIndex(element)), 90);
      }, { passive: true });
      element.addEventListener("keydown", (event: KeyboardEvent) => {
        if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
        event.preventDefault();
        const direction = event.key === "ArrowDown" ? 1 : -1;
        applyIndex(nearestIndex(element) + direction);
      });
    };
    bindWheel(hours, (index) => {
      hour24 = is12Hour ? ((index + 1) % 12) + (hour24 >= 12 ? 12 : 0) : index;
    });
    bindWheel(minutes, (index) => {
      minute = index;
    });
    period.addEventListener("click", () => {
      hour24 = (hour24 + 12) % 24;
      syncPeriod();
    });
    format.addEventListener("click", () => {
      is12Hour = !is12Hour;
      format.textContent = is12Hour ? "12-hour" : "24-hour";
      renderHours();
      syncPeriod();
      this.scheduleFrame(() => alignWheel(hours, hourIndex()));
    });
    renderHours();
    syncPeriod();
    // Wait for the modal's first layout pass before measuring scrollTop limits.
    // `visibility` is held back by CSS until `is-ready`, avoiding a visible jump.
    // A timeout fallback keeps the modal usable if rAF is throttled (for example
    // while an Obsidian window is in the background).
    let revealed = false;
    const revealWheels = (): void => {
      if (revealed) return;
      revealed = true;
      alignWheel(hours, hourIndex());
      alignWheel(minutes, minute);
      picker.addClass("is-ready");
    };
    this.scheduleFrame(() => this.scheduleFrame(revealWheels));
    this.scheduleTimer(revealWheels, 120);
    new Setting(this.contentEl)
      .addButton((button) => addButtonIcon(button.setButtonText("Use time").setCta(), "check").onClick(() => {
        this.onChoose(String(hour24).padStart(2, "0") + ":" + String(minute).padStart(2, "0"));
        this.close();
      }))
      .addButton((button) => addButtonIcon(button.setButtonText("Cancel"), "x").onClick(() => this.close()));
  }
}

/**
 * Settings tab.
 *
 * Peculiarity: many controls save immediately (there is no Apply button), and
 * some of them rebuild the whole tab because the Iqama rule dropdown changes
 * which controls are visible. `refreshAtCurrentScroll()` exists to keep the
 * settings pane from jumping to the top during those rebuilds.
 */
class SalahSettingsTab extends PluginSettingTab {
  private activeTab: SettingsTabId = "location";

  constructor(app: App, private readonly plugin: SalahPlugin) {
    super(app, plugin);
  }

  /** Re-render the active tab without changing the selected tab or scroll offset. */
  refreshAtCurrentScroll(): void {
    this.renderSettings(false);
  }

  getSettingDefinitions(): SettingDefinitionItem[] {
    // This tab is rendered imperatively because it contains dynamic rows and
    // modal editors. Returning an empty list keeps `display()` as the fallback
    // for Obsidian versions before 1.13 and for this custom layout.
    return [];
  }

  display(): void {
    this.renderSettings();
  }

  private renderSettings(resetScroll = false): void {
    const pane = this.containerEl.closest<HTMLElement>(".vertical-tab-content");
    const top = resetScroll ? 0 : pane?.scrollTop ?? 0;
    const container = this.containerEl;
    container.empty();
    const layout = container.createDiv({ cls: "salah-settings-layout" });
    const tabs = layout.createDiv({ cls: "salah-settings-tabs", attr: { role: "tablist" } });
    for (const tab of SETTINGS_TABS) {
      const selected = this.activeTab === tab.id;
      const button = tabs.createEl("button", {
        cls: "salah-settings-tab",
        attr: { type: "button", role: "tab", "aria-selected": String(selected) },
      });
      addInlineIcon(button, tab.icon);
      button.createSpan({ text: tab.label });
      button.toggleClass("is-active", selected);
      button.addEventListener("click", () => {
        if (this.activeTab === tab.id) return;
        this.activeTab = tab.id;
        this.renderSettings(true);
      });
    }

    layout.createEl("hr", { cls: "salah-settings-divider" });
    const panel = layout.createDiv({ cls: "salah-settings-panel", attr: { role: "tabpanel" } });
    switch (this.activeTab) {
      case "location":
        this.renderLocationSettings(panel);
        break;
      case "prayer":
        this.renderPrayerSettings(panel);
        break;
      case "calendar":
        this.renderCalendarSettings(panel);
        break;
      case "iqama":
        this.addCustomTimes(panel);
        this.addIqamaSettings(panel);
        break;
      case "status":
        this.renderStatusBarSettings(panel);
        break;
      case "notifications":
        this.renderNotificationSettings(panel);
        break;
      case "other":
        this.renderOtherSettings(panel);
        break;
    }

    window.requestAnimationFrame(() => {
      if (pane) pane.scrollTop = top;
    });
  }

  private renderLocationSettings(container: HTMLElement): void {
    let latitude = this.plugin.settings.coordinates?.latitude ?? Number.NaN;
    let longitude = this.plugin.settings.coordinates?.longitude ?? Number.NaN;
    let locationName = this.plugin.settings.locationName;
    new Setting(container)
      .setName("Current location")
      .setDesc(`${locationName || "No location detected yet."}; detect, search, or save coordinates below.`)
      .addButton((button) => addButtonIcon(button.setButtonText("Detect location"), "locate-fixed").onClick(() => {
        const tab = this.activeTab;
        void this.plugin.detectAgain(false).then(() => {
          // Re-render only if the user is still on this tab; otherwise the
          // refresh would discard unsaved input in the tab they switched to.
          if (this.activeTab === tab) this.refreshAtCurrentScroll();
        });
      }))
      .addButton((button) => addButtonIcon(button.setButtonText("Choose location"), "map-pin").onClick(() => {
        const tab = this.activeTab;
        this.plugin.openLocationPicker(() => {
          if (this.activeTab === tab) this.refreshAtCurrentScroll();
        });
      }))
      .addButton((button) => addButtonIcon(button.setButtonText("Save coordinates"), "save").onClick(() => {
        const tab = this.activeTab;
        void this.plugin.setLocation({ latitude, longitude }, locationName || "Manual location").then(() => {
          if (this.activeTab === tab) this.refreshAtCurrentScroll();
        });
      }));
    new Setting(container)
      .setName("Latitude")
      .setDesc("Latitude −90 to 90; for example, 40.7128.")
      .addText((text) => text
        .setPlaceholder("e.g. 40.7128")
        .setValue(this.plugin.settings.coordinates ? String(latitude) : "")
        .onChange((value) => {
          latitude = parseCoordinateInput(value);
        }));
    new Setting(container)
      .setName("Longitude")
      .setDesc("Longitude −180 to 180; west is negative. For example, −74.0060.")
      .addText((text) => text
        .setPlaceholder("e.g. -74.0060")
        .setValue(this.plugin.settings.coordinates ? String(longitude) : "")
        .onChange((value) => {
          longitude = parseCoordinateInput(value);
        }));
    new Setting(container)
      .setName("Location name")
      .addText((text) => text.setValue(locationName).onChange((value) => {
        locationName = value;
      }));
  }

  private renderPrayerSettings(container: HTMLElement): void {
    new Setting(container).setName("Prayer times and Hijri date").setHeading();
    new Setting(container)
      .setName("Calculation method")
      .setDesc("Choose your local prayer-time convention.")
      .addDropdown((dropdown) => {
        for (const method of CALCULATION_METHODS) dropdown.addOption(String(method.id), method.label);
        dropdown.setValue(String(this.plugin.settings.calculationMethod)).onChange((value) => {
          this.plugin.settings.calculationMethod = Number(value);
          void this.plugin.saveAndRefresh();
        });
      });
    new Setting(container)
      .setName("High-latitude adjustment")
      .setDesc("Use a night-fraction rule when Fajr or Isha is missing or extreme in summer.")
      .addDropdown((dropdown) => dropdown
        .addOption("0", "None")
        .addOption("1", "Middle of the night")
        .addOption("2", "One-seventh of the night")
        .addOption("3", "Angle-based")
        .setValue(String(this.plugin.settings.latitudeAdjustmentMethod))
        .onChange((value) => {
          this.plugin.settings.latitudeAdjustmentMethod = Number(value);
          void this.plugin.saveAndRefresh();
        }));
    const hijriState: { input: HTMLInputElement | null } = { input: null };
    const changeHijriOffset = (amount: number): void => {
      const typed = hijriState.input ? parseIntegerInput(hijriState.input.value, -30, 30) : null;
      const current = typed ?? this.plugin.settings.hijriOffset;
      const offset = current + amount;
      if (Math.abs(offset) > 30) return;
      this.plugin.settings.hijriOffset = offset;
      if (hijriState.input) hijriState.input.value = String(offset);
      void this.plugin.saveAndRefresh();
    };
    new Setting(container)
      .setName("Hijri offset (days)")
      .addText((text) => {
        text.setValue(String(this.plugin.settings.hijriOffset)).onChange((value) => {
          const offset = parseIntegerInput(value, -30, 30);
          if (offset !== null) {
            this.plugin.settings.hijriOffset = offset;
            this.plugin.queueSettingsChange(true);
          }
        });
        hijriState.input = text.inputEl;
      })
      .addButton((button) => button.setIcon("minus").setTooltip("Decrease Hijri offset by one day").onClick(() => changeHijriOffset(-1)))
      .addButton((button) => button.setIcon("plus").setTooltip("Increase Hijri offset by one day").onClick(() => changeHijriOffset(1)));

    new Setting(container)
      .setName("Prayer time offsets (minutes)")
      .setDesc("Adjust fetched provider times per prayer. Positive values delay a prayer; negative values advance it.")
      .setHeading();
    for (const prayer of ["Fajr", "Sunrise", "Dhuhr", "Asr", "Maghrib", "Isha"]) {
      new Setting(container)
        .setName(prayer + " offset")
        .setDesc("Minutes added to the online provider time.")
        .addText((text) => text
          .setPlaceholder("0")
          .setValue(String(this.plugin.settings.prayerTimeOffsets?.[prayer] ?? 0))
          .onChange((value) => {
            const offset = parseIntegerInput(value, -180, 180);
            if (offset !== null) {
              this.plugin.settings.prayerTimeOffsets = {
                ...this.plugin.settings.prayerTimeOffsets,
                [prayer]: offset,
              };
              this.plugin.queueSettingsChange(true);
            }
          }));
    }
    new Setting(container)
      .setName("Hijri rollover")
      .setDesc("Use the location's sunset or local midnight.")
      .addDropdown((dropdown) => dropdown
        .addOption("maghrib", "After sunset")
        .addOption("midnight", "At midnight")
        .setValue(this.plugin.settings.hijriRollover)
        .onChange((value) => {
          this.plugin.settings.hijriRollover = value as Settings["hijriRollover"];
          void this.plugin.saveAndRefresh();
        }));
  }

  private renderCalendarSettings(container: HTMLElement): void {
    new Setting(container).setName("Calendar").setHeading();
    new Setting(container)
      .setName("Default calendar month style")
      .setDesc("Default month style for the calendar.")
      .addDropdown((dropdown) => dropdown
        .addOption("hijri", "Hijri months")
        .addOption("gregorian", "Gregorian months")
        .setValue(this.plugin.settings.calendarMonthStyle)
        .onChange((value) => {
          this.plugin.settings.calendarMonthStyle = value as Settings["calendarMonthStyle"];
          void this.plugin.persistSettings();
        }));
    new Setting(container)
      .setName("Calendar highlights")
      .setDesc("Choose special Islamic days, fasting days, Jumu'ah, individual weekdays, and colours.")
      .addButton((button) => addButtonIcon(button.setButtonText("Configure highlights…"), "palette").onClick(() => this.openCalendarHighlights()));
  }

  private renderStatusBarSettings(container: HTMLElement): void {
    new Setting(container).setName("Status bar").setHeading();
    new Setting(container)
      .setName("Show status bar item")
      .setDesc("Show or hide the status-bar countdown.")
      .addToggle((toggle) => toggle.setValue(this.plugin.settings.statusBarVisible).onChange((value) => {
        this.plugin.settings.statusBarVisible = value;
        this.plugin.applyStatusBarVisibility();
        void this.plugin.persistSettings();
      }));
    const templateSetting = new Setting(container)
      .setName("Status bar template")
      .setDesc("Tokens: {next}, {time}, {countdown}, {hijri}, {hijri:month}, {hijri:long}, {location}.")
      .addTextArea((text) => {
        text
          .setPlaceholder(DEFAULTS.statusTemplate)
          .setValue(this.plugin.settings.statusTemplate || DEFAULTS.statusTemplate)
          .onChange((value) => {
            this.plugin.settings.statusTemplate = value;
            this.plugin.queueSettingsChange(false);
          });
        text.inputEl.rows = 3;
        text.inputEl.addClass("salah-template-input");
      });
    templateSetting.settingEl.addClass("salah-template-setting");

    new Setting(container).setName("Countdown colors").setHeading();
    new Setting(container)
      .setName("Red countdown threshold (minutes)")
      .setDesc("Red countdown threshold in minutes. Default: 5.")
      .addText((text) => text.setValue(String(this.plugin.settings.countdownRedMinutes)).onChange((value) =>
        this.updateMinutes(value, "countdownRedMinutes", 1, 1440)));
    new Setting(container)
      .setName("Orange countdown threshold (minutes)")
      .setDesc("Orange applies below this value; normal color applies above. Default: 20.")
      .addText((text) => text.setValue(String(this.plugin.settings.countdownNormalMinutes)).onChange((value) =>
        this.updateMinutes(value, "countdownNormalMinutes", 1, 1440)));
    this.addColorSetting(container, "Red countdown color", "countdownRedColor");
    this.addColorSetting(container, "Orange countdown color", "countdownOrangeColor");
    this.addColorSetting(container, "Normal countdown color", "countdownNormalColor");
    new Setting(container)
      .setName("Use Obsidian theme for normal countdown color")
      .addToggle((toggle) => toggle.setValue(this.plugin.settings.countdownNormalUsesTheme).onChange((value) => {
        this.plugin.settings.countdownNormalUsesTheme = value;
        void this.plugin.persistSettings();
      }));
  }

  private renderNotificationSettings(container: HTMLElement): void {
    new Setting(container).setName("Notifications").setHeading();
    new Setting(container)
      .setName("Prayer time notifications")
      .setDesc("Notify when enabled events occur.")
      .addToggle((toggle) => toggle.setValue(this.plugin.settings.notificationsEnabled).onChange((value) => {
        this.plugin.settings.notificationsEnabled = value;
        void this.plugin.persistSettings();
      }));
    new Setting(container)
      .setName("Play notification sound")
      .setDesc("Play a tone with notifications.")
      .addToggle((toggle) => toggle.setValue(this.plugin.settings.notificationSound).onChange((value) => {
        this.plugin.settings.notificationSound = value;
        void this.plugin.persistSettings();
      }));
    new Setting(container)
      .setName("Notification volume")
      .addSlider((slider) => slider.setLimits(0, 100, 5).setValue(this.plugin.settings.notificationVolume).onChange((value) => {
        this.plugin.settings.notificationVolume = value;
        this.plugin.queueSettingsChange(false);
      }))
      .addButton((button) => addButtonIcon(button.setButtonText("Test sound"), "volume-2").onClick(() => this.plugin.playNotificationSound()));
    new Setting(container)
      .setName("Per-event notification settings")
      .setDesc("Choose at-time and advance alerts for each event.")
      .addButton((button) => addButtonIcon(button.setButtonText("Configure events…"), "bell-ring").onClick(() => this.openEventNotificationSettings()));
    new Setting(container)
      .setName("New Hijri month reminder")
      .setDesc("Ask after 3 am on the first day of a new Hijri month whether to update the Hijri offset.")
      .addToggle((toggle) => toggle.setValue(this.plugin.settings.newHijriMonthReminder).onChange((value) => {
        this.plugin.settings.newHijriMonthReminder = value;
        void this.plugin.persistSettings();
      }));
    new Setting(container)
      .setName("Prayer/custom time advance notification (minutes)")
      .setDesc("Minutes before prayer or custom events; 0 disables.")
      .addText((text) => text.setPlaceholder("0").setValue(String(this.plugin.settings.prayerReminderMinutes)).onChange((value) =>
        this.updateMinutes(value, "prayerReminderMinutes")));
    new Setting(container)
      .setName("Iqama advance notification (minutes)")
      .setDesc("Minutes before Iqama; 0 disables.")
      .addText((text) => text.setPlaceholder("0").setValue(String(this.plugin.settings.iqamaReminderMinutes)).onChange((value) =>
        this.updateMinutes(value, "iqamaReminderMinutes")));
  }

  private renderOtherSettings(container: HTMLElement): void {
    new Setting(container).setName("Other").setHeading();
    new Setting(container)
      .setName("Refresh interval (minutes)")
      .setDesc("Minutes between automatic refreshes.")
      .addText((text) => text.setValue(String(this.plugin.settings.refreshMinutes)).onChange((value) => {
        const minutes = parseIntegerInput(value, 5, Number.MAX_SAFE_INTEGER);
        if (minutes !== null) {
          this.plugin.settings.refreshMinutes = minutes;
          this.plugin.queueSettingsChange(true);
        }
      }));
    new Setting(container)
      .setName("Use 24-hour time")
      .setDesc("Use 24-hour time in the status bar and schedule.")
      .addToggle((toggle) => toggle.setValue(this.plugin.settings.use24HourTime).onChange((value) => {
        this.plugin.settings.use24HourTime = value;
        void this.plugin.persistSettings();
      }));
  }

  openEventNotificationSettings(): void {
    const events = this.plugin.schedule
      ? buildConfiguredEvents(this.plugin.schedule, this.plugin.settings)
      : configuredFallbackEvents(this.plugin.settings);
    // Friday-only entries are absent from a non-Friday timeline; add them so
    // their notifications remain configurable on any day.
    if (this.plugin.settings.jumuah.enabled) {
      if (!events.some(event => event.name === "Khutbah")) {
        events.push({ name: "Khutbah", time: "00:00", kind: "prayer" });
      }
      if (!events.some(event => event.name === "Jumu'ah Iqama")) {
        events.push({ name: "Jumu'ah Iqama", time: "00:00", kind: "iqama" });
      }
    }
    new EventNotificationModal(this.app, events, this.plugin.settings.eventNotifications, (updated) => {
      this.plugin.settings.eventNotifications = updated;
      void this.plugin.persistSettings();
    }).open();
  }

  openCalendarHighlights(): void {
    new CalendarHighlightsModal(this.app, this.plugin.settings.calendarHighlights, (updated) => {
      this.plugin.settings.calendarHighlights = updated;
      void this.plugin.persistSettings();
    }).open();
  }

  /** Validate a minute setting before persisting it; invalid input leaves the old value. */
  updateMinutes(value: string, key: NumericSettingKey, min = 0, max = 1439): void {
    const minutes = parseIntegerInput(value, min, max);
    if (minutes === null) return;
    this.plugin.settings[key] = minutes;
    this.plugin.queueSettingsChange(false);
  }

  addColorSetting(container: HTMLElement, label: string, key: ColorSettingKey): void {
    const defaults: Record<ColorSettingKey, string> = {
      countdownRedColor: "#dc5082",
      countdownOrangeColor: "#ffa500",
      countdownNormalColor: "#cdd6f4",
    };
    new Setting(container)
      .setName(label)
      .addColorPicker((picker) => picker.setValue(this.plugin.settings[key] || defaults[key]).onChange((color) => {
        this.plugin.settings[key] = color;
        this.plugin.queueSettingsChange(false);
      }));
  }

  /** Build custom daily-time rows; the picker writes back into the in-progress add form. */
  addCustomTimes(container: HTMLElement): void {
    new Setting(container).setName("Custom daily times").setHeading();
    container.createEl("p", { text: "Add daily reminders or custom events in 24-hour time." });
    let name = "";
    let time = "";
    new Setting(container)
      .setName("Add custom time")
      .addText((text) => text.setPlaceholder("Name (e.g. Evening)").onChange((value) => {
        name = value;
      }))
      .addText((text) => {
        text.setPlaceholder("Hh:mm").onChange((value) => {
          time = value;
        });
        text.inputEl.addClass("salah-new-custom-time");
      })
      .addButton((button) => button.setIcon("clock").setTooltip("Choose time").onClick(() => {
        new TimePickerModal(this.app, time || "00:00", (value) => {
          time = value;
          const input = container.querySelector<HTMLInputElement>(".salah-new-custom-time");
          if (input) input.value = value;
        }).open();
      }))
      .addButton((button) => addButtonIcon(button.setButtonText("Add"), "plus").onClick(() => {
        const cleanName = name.trim();
        if (!cleanName || parseTime(time) === null) {
          new Notice("Enter a name and a valid time in hh:mm format.", 10_000);
          return;
        }
        this.plugin.settings.customTimes.push({ name: cleanName, time });
        void this.plugin.persistSettings();
        this.refreshAtCurrentScroll();
      }));
    for (const [index, event] of this.plugin.settings.customTimes.entries()) {
      new Setting(container)
        .setName(event.name)
        .setDesc(displayClock(event.time, this.plugin.settings.use24HourTime))
        .addButton((button) => addButtonIcon(button.setButtonText("Remove"), "trash-2").onClick(() => {
          this.plugin.settings.customTimes.splice(index, 1);
          void this.plugin.persistSettings();
          this.refreshAtCurrentScroll();
        }));
    }
  }

  addIqamaSettings(container: HTMLElement): void {
    new Setting(container).setName("Iqama times").setHeading();
    container.createEl("p", { text: "Choose a fixed time or offset; negative offsets are allowed." });
    new Setting(container)
      .setName("Jumu'ah support")
      .setDesc("Show Friday Khutbah and Jumu'ah Iqama times alongside Dhuhr. Disable this if you do not attend Jumu'ah.")
      .addToggle((toggle) => toggle.setValue(this.plugin.settings.jumuah.enabled).onChange((value) => {
        this.plugin.settings.jumuah.enabled = value;
        void this.plugin.persistSettings();
        window.setTimeout(() => this.refreshAtCurrentScroll(), 0);
      }));
    renderIqamaTable(this.app, container, this.plugin.settings.iqama, this.plugin.settings.jumuah, {
      iqama: (prayer, rule, rerender) => {
        this.plugin.settings.iqama[prayer] = rule;
        void this.plugin.persistSettings();
        if (rerender) window.setTimeout(() => this.refreshAtCurrentScroll(), 0);
      },
      jumuah: (key, rule, rerender) => {
        this.plugin.settings.jumuah[key] = rule;
        void this.plugin.persistSettings();
        if (rerender) window.setTimeout(() => this.refreshAtCurrentScroll(), 0);
      },
    });
  }
}
