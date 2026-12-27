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
  Coordinates,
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
import { buildConfiguredEvents, buildFallbackEvents, iqamaEventName, prayerDisplayName } from "./src/schedule-events";
import { renderStatusTemplate, resetStatusTemplate } from "./src/status-template";
import { NextEventTracker, createNextOccurrenceResolver, formatClockText, localMinuteIndex, nextOccurrenceInstant, parseTime } from "./src/time";
import { addButtonIcon, addInlineIcon, createIconHeading } from "./src/ui-icons";
import { jumuahRuleForSelection, jumuahRuleSelection } from "./src/jumuah";
import { CoalescedWriter } from "./src/persistence";
import { NotificationLedger } from "./src/notification-ledger";
import { usableCachedSchedule } from "./src/schedule-cache";
import { dateAtLocation, locationDateKey, minutesAtLocation } from "./src/hijri-date";
import {
  HIJRI_MONTH_NAMES,
  SPECIAL_HIGHLIGHT_OPTIONS,
  shouldNotifySpecialDay,
  specialDayNotice,
  specialDaysForDay,
} from "./src/islamic-events";
import { DEFAULTS, MAX_IQAMA_OFFSET_MINUTES, MAX_REFRESH_MINUTES, MIN_IQAMA_OFFSET_MINUTES, MIN_REFRESH_MINUTES, mergeSettings } from "./src/settings";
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

function addIqamaRuleOptions(dropdown: DropdownComponent, prayer: string): DropdownComponent {
  dropdown.addOption("disabled", "Disabled").addOption("fixed", "Fixed time");
  if (prayer === "Tahajjud") {
    dropdown.addOption("offset-last-third", "Offset from last third").addOption("offset-fajr", "Offset from Fajr");
  } else {
    dropdown.addOption("offset", "Offset from " + prayerDisplayName(prayer));
  }
  return dropdown;
}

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

const displayClock = formatClockText;

function scheduleLines(schedule: Schedule, events: TimelineEvent[], settings: Settings): string[] {
  const use24Hour = settings.use24HourTime;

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

function sameCoordinates(left: Coordinates, right: Coordinates): boolean {
  return Math.abs(left.latitude - right.latitude) < 1e-6 && Math.abs(left.longitude - right.longitude) < 1e-6;
}

export default class SalahPlugin extends Plugin {
  settings: Settings = DEFAULTS;
  schedule: Schedule | null = null;
  private statusBar: HTMLElement | null = null;
  private minuteTimer = 0;
  private refreshTimer = 0;
  private refreshRetryTimer = 0;
  private maghribTimer = 0;
  private maghribRefreshAt = 0;
  private scheduleRefreshSequence = 0;
  private scheduleSettingsRevision = 0;
  private locationRequestId = 0;
  private loadingLocation = false;
  private notificationAudioContext: AudioContext | null = null;
  private settingsWriter!: CoalescedWriter<Settings>;
  private refreshDebounceTimer = 0;
  private refreshFailureNotified = false;
  private scheduleError = false;
  private settingsRevision = 0;
  private eventsCache: { schedule: Schedule; revision: number; events: TimelineEvent[] } | null = null;
  private tooltipCache: { schedule: Schedule; revision: number; text: string } | null = null;
  private scheduleCoordinates: Coordinates | null = null;
  private scheduleModal: ScheduleModal | null = null;
  private lastStatusTooltip = "";
  private readonly nextEventTracker = new NextEventTracker();
  private unloaded = false;
  private dayRefreshKey = "";

  async onload(): Promise<void> {
    this.settings = mergeSettings(await this.loadData());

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

    this.statusBar.onClickEvent((event) => {
      if (event.button !== 0) return;
      this.openSchedule();
    });

    this.registerDomEvent(this.statusBar, "contextmenu", (event) => {
      event.preventDefault();
      this.openStatusBarMenu(event);
    });

    this.applyStatusBarVisibility();
    this.renderStatus();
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
      callback: () => {
        this.closeScheduleModal();
        new PrayerCalendarModal(
          this.app,
          this.settings,
          this.schedule?.hijriNumeric,
          () => void this.persistSettings(),
          this.schedule?.timezone,
        ).open();
      },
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

    this.app.workspace.onLayoutReady(() => {
      if (!this.unloaded) void this.initialize();
    });
  }

  onunload(): void {
    this.unloaded = true;
    window.clearTimeout(this.minuteTimer);
    window.clearInterval(this.refreshTimer);
    window.clearTimeout(this.refreshRetryTimer);
    this.refreshRetryTimer = 0;
    window.clearTimeout(this.refreshDebounceTimer);
    this.refreshDebounceTimer = 0;
    window.clearTimeout(this.maghribTimer);
    this.maghribTimer = 0;
    this.maghribRefreshAt = 0;
    this.eventsCache = null;
    this.tooltipCache = null;
    this.closeScheduleModal();
    this.settingsWriter?.dispose().catch((error: unknown) => {
      console.error("Salah & Hijri Times: couldn't flush pending settings.", error);
    });
    if (this.notificationAudioContext) {
      const context = this.notificationAudioContext;
      this.notificationAudioContext = null;
      void context.close().catch((error: unknown) => {
        console.warn("Salah & Hijri Times: couldn't close notification audio.", error);
      });
    }
  }

  async initialize(): Promise<void> {
    if (this.unloaded) return;
    if (!this.settings.coordinates) {
      await this.detectAgain();
      return;
    }
    this.restoreCachedSchedule();
    if (this.unloaded) return;
    await this.refreshSchedule();
  }

  private restoreCachedSchedule(): boolean {
    const cached = usableCachedSchedule(this.settings.cachedSchedule, {
      coordinates: this.settings.coordinates,
      calculationMethod: this.settings.calculationMethod,
      latitudeAdjustmentMethod: this.settings.latitudeAdjustmentMethod,
      prayerTimeOffsets: this.settings.prayerTimeOffsets,
      hijriOffset: this.settings.hijriOffset,
      hijriRollover: this.settings.hijriRollover,
      locationName: this.settings.locationName,
    });
    if (!cached) {
      if (this.settings.cachedSchedule) {
        this.settings.cachedSchedule = null;
        this.settingsWriter.schedule();
      }
      return false;
    }
    this.schedule = cached.schedule;
    this.scheduleCoordinates = { ...cached.coordinates };
    this.scheduleError = false;
    this.armMaghribTimer();
    this.tick();
    return true;
  }

  async detectAgain(announceSuccess = true): Promise<void> {
    if (this.unloaded) return;
    if (this.loadingLocation) {
      if (announceSuccess) new Notice("Location detection is already in progress.", 10_000);
      return;
    }
    this.loadingLocation = true;
    const requestId = ++this.locationRequestId;
    try {
      const result = await detectLocation();

      if (this.unloaded || requestId !== this.locationRequestId) return;
      this.cancelQueuedRefresh();
      if (announceSuccess) new Notice("Approximate location detected: " + result.name + ". Review it in settings.", 10_000);
      this.settings.coordinates = result.coordinates;
      this.settings.locationName = result.name;
      this.settings.cachedSchedule = null;
      this.scheduleCoordinates = null;
      this.schedule = null;
      window.clearTimeout(this.maghribTimer);
      this.maghribTimer = 0;
      this.maghribRefreshAt = 0;
      this.scheduleError = false;
      this.eventsCache = null;
      this.tooltipCache = null;
      this.scheduleSettingsRevision++;
      this.renderStatus();
      await this.flushSettings();
      if (this.unloaded || requestId !== this.locationRequestId) return;
      await this.refreshSchedule();
    } catch (error) {
      console.warn("Salah & Hijri Times location lookup failed.", error);
      if (this.unloaded || requestId !== this.locationRequestId) return;
      new Notice("Automatic location detection failed. Enter latitude and longitude in plugin settings.", 10_000);
    } finally {
      this.loadingLocation = false;
      if (!this.unloaded && requestId === this.locationRequestId) this.renderStatus();
    }
  }

  openLocationPicker(onSelected?: () => void): void {
    this.closeScheduleModal();
    new LocationSearchModal(this.app, (place) => {
      if (this.unloaded) return;
      const name = [place.name, place.admin1, place.country].filter(Boolean).join(", ");
      void this.setLocation({ latitude: place.latitude, longitude: place.longitude }, name).then(() => {
        if (!this.unloaded) onSelected?.();
      });
    }).open();
  }

  openHijriOffsetEditor(): void {
    this.closeScheduleModal();
    new HijriOffsetModal(this.app, this.settings.hijriOffset, (offset) => {
      this.settings.hijriOffset = offset;
      new Notice("Hijri offset updated.", 10_000);
      void this.saveAndRefresh();
    }).open();
  }

  openIqamaEditor(): void {
    this.closeScheduleModal();
    new IqamaEditorModal(this.app, this.settings.iqama, this.settings.jumuah, ({ iqama, jumuah }) => {
      this.settings.iqama = iqama;
      this.settings.jumuah = jumuah;
      void this.persistSettings(true).then(() => new Notice("Iqama times updated.", 10_000));
    }).open();
  }

  async refreshNow(): Promise<void> {
    if (this.unloaded) return;
    if (!this.settings.coordinates) {
      new Notice("Choose or enter a location before refreshing prayer times.", 10_000);
      return;
    }
    this.cancelQueuedRefresh();
    await this.flushSettings();
    if (await this.refreshSchedule(false, true)) new Notice("Prayer and Hijri times refreshed.", 10_000);
  }

  async setLocation(coordinates: { latitude: number; longitude: number }, name: string): Promise<void> {
    if (this.unloaded) return;
    if (!validCoordinates(coordinates)) {
      new Notice("Coordinates must be latitude −90 to 90 and longitude −180 to 180.", 10_000);
      return;
    }

    this.locationRequestId++;
    this.cancelQueuedRefresh();
    this.settings.coordinates = coordinates;
    this.settings.locationName = name || "Manual location";
    this.settings.cachedSchedule = null;
    this.scheduleCoordinates = null;
    this.schedule = null;
    window.clearTimeout(this.maghribTimer);
    this.maghribTimer = 0;
    this.maghribRefreshAt = 0;
    this.scheduleError = false;
    this.eventsCache = null;
    this.tooltipCache = null;
    this.scheduleSettingsRevision++;
    this.renderStatus();
    await this.flushSettings();
    new Notice("Location saved.", 10_000);
    if (this.unloaded) return;
    await this.refreshSchedule();
  }

  applyStatusBarVisibility(): void {
    if (this.statusBar) this.statusBar.toggleClass("salah-status-hidden", !this.settings.statusBarVisible);
  }

  private async flushSettings(): Promise<void> {
    try {
      await this.settingsWriter.flush();
    } catch (error) {
      console.error("Salah & Hijri Times: couldn't save settings.", error);
    }
  }

  private invalidateEventCaches(): void {
    this.settingsRevision++;
    this.eventsCache = null;
    this.tooltipCache = null;
  }

  async persistSettings(eventsChanged = false): Promise<void> {
    if (eventsChanged) this.invalidateEventCaches();
    await this.flushSettings();
    this.applyStatusBarVisibility();
    this.renderStatus();
  }

  async saveAndRefresh(): Promise<void> {
    this.cancelQueuedRefresh();
    this.scheduleSettingsRevision++;
    this.settings.cachedSchedule = null;
    this.armMaghribTimer();
    await this.flushSettings();
    await this.refreshSchedule();
  }

  queueSettingsChange(refresh = false, eventsChanged = false): void {
    if (eventsChanged) this.invalidateEventCaches();
    this.settingsWriter.schedule();
    if (!refresh) {
      this.renderStatus();
      return;
    }

    this.scheduleSettingsRevision++;
    this.settings.cachedSchedule = null;
    this.armMaghribTimer();
    window.clearTimeout(this.refreshDebounceTimer);
    this.refreshDebounceTimer = window.setTimeout(() => {
      this.refreshDebounceTimer = 0;
      void this.refreshSchedule();
    }, 450);
  }

  private cancelQueuedRefresh(): void {
    if (!this.refreshDebounceTimer) return;
    window.clearTimeout(this.refreshDebounceTimer);
    this.refreshDebounceTimer = 0;
  }

  private refreshIfDayChanged(now = new Date()): void {
    const schedule = this.schedule;
    if (!schedule || this.unloaded) return;
    const loadedDate = schedule.localDate ?? this.settings.cachedSchedule?.locationDate;
    if (!loadedDate) return;
    const today = dateAtLocation(now, schedule.timezone);
    if (today === loadedDate || this.dayRefreshKey === today) return;
    this.dayRefreshKey = today;
    void this.refreshSchedule(false);
  }

  private armRefreshTimer(): void {
    window.clearInterval(this.refreshTimer);
    const minutes = Number.isInteger(this.settings.refreshMinutes)
      ? Math.min(MAX_REFRESH_MINUTES, Math.max(MIN_REFRESH_MINUTES, this.settings.refreshMinutes))
      : DEFAULTS.refreshMinutes;
    this.refreshTimer = window.setInterval(
      () => void this.refreshSchedule(),
      minutes * 60_000,
    );
  }

  private armMaghribTimer(): void {
    window.clearTimeout(this.maghribTimer);
    this.maghribTimer = 0;
    this.maghribRefreshAt = 0;
    if (this.unloaded || !this.schedule || this.settings.hijriRollover !== "maghrib") return;
    const maghrib = this.schedule.prayers.find(prayer => prayer.name === "Maghrib")?.time;
    if (!maghrib) return;
    const minutes = parseTime(maghrib);
    if (minutes === null) return;
    const now = new Date();
    const target = nextOccurrenceInstant(minutes, now, this.schedule.timezone);
    this.maghribRefreshAt = target.getTime();
    const delay = Math.max(0, target.getTime() - now.getTime()) + 1000;
    this.maghribTimer = window.setTimeout(() => {
      this.maghribTimer = 0;
      this.maghribRefreshAt = 0;
      if (!this.unloaded) void this.refreshSchedule(false);
    }, delay);
  }

  private closeScheduleModal(): void {
    if (!this.scheduleModal) return;
    const modal = this.scheduleModal;
    this.scheduleModal = null;
    modal.close();
  }

  async refreshSchedule(announceRecovery = true, forceRefresh = false): Promise<boolean> {
    const coordinates = this.settings.coordinates;
    if (!coordinates) return false;
    window.clearTimeout(this.refreshRetryTimer);
    this.refreshRetryTimer = 0;
    const sequence = ++this.scheduleRefreshSequence;
    const scheduleRevision = this.scheduleSettingsRevision;
    const settings: Settings = { ...this.settings, coordinates: { ...coordinates } };
    const timeZoneHint = this.scheduleCoordinates && sameCoordinates(this.scheduleCoordinates, coordinates)
      ? this.schedule?.timezone
      : undefined;
    try {
      const schedule = await loadSchedule(settings, new Date(), { forceRefresh, timeZoneHint });
      if (this.unloaded || sequence !== this.scheduleRefreshSequence) return false;
      if (scheduleRevision !== this.scheduleSettingsRevision) return false;
      this.schedule = schedule;
      this.scheduleError = false;
      this.scheduleCoordinates = { ...coordinates };
      this.settings.cachedSchedule = {
        schedule,
        fetchedAt: Date.now(),
        locationDate: schedule.localDate ?? dateAtLocation(new Date(), schedule.timezone),
        coordinates: { ...coordinates },
        calculationMethod: settings.calculationMethod,
        latitudeAdjustmentMethod: settings.latitudeAdjustmentMethod,
        prayerTimeOffsets: { ...(settings.prayerTimeOffsets ?? {}) },
        hijriOffset: settings.hijriOffset,
        hijriRollover: settings.hijriRollover,
      };
      this.eventsCache = null;
      this.tooltipCache = null;
      this.settingsWriter.schedule();
      this.tick();
      this.armRefreshTimer();
      this.armMaghribTimer();
      if (this.refreshFailureNotified) {
        this.refreshFailureNotified = false;
        if (announceRecovery) new Notice("Prayer and Hijri times refreshed after a connection problem.", 10_000);
      }
      return true;
    } catch (error) {
      if (this.unloaded || sequence !== this.scheduleRefreshSequence) return false;
      if (scheduleRevision !== this.scheduleSettingsRevision) return false;
      this.scheduleError = true;
      this.armRefreshTimer();
      this.scheduleRetryAfterFailure();
      this.renderStatus();
      if (!this.refreshFailureNotified || forceRefresh) {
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

  private scheduleRetryAfterFailure(): void {
    if (this.unloaded || this.refreshRetryTimer) return;
    this.refreshRetryTimer = window.setTimeout(() => {
      this.refreshRetryTimer = 0;
      void this.refreshSchedule();
    }, 30_000);
  }

  private runTickStep(label: string, step: () => void): void {
    try {
      step();
    } catch (error) {
      console.error(`Salah & Hijri Times: ${label} failed.`, error);
    }
  }

  tick(): void {
    if (this.unloaded) return;
    const now = new Date();
    if (this.maghribRefreshAt && now.getTime() >= this.maghribRefreshAt) {
      window.clearTimeout(this.maghribTimer);
      this.maghribTimer = 0;
      this.maghribRefreshAt = 0;
      void this.refreshSchedule(false);
    }
    try {
      this.runTickStep("day check", () => this.refreshIfDayChanged(now));
      this.runTickStep("status", () => this.renderStatus(now));
      this.runTickStep("notifications", () => this.checkNotifications(now));
      this.runTickStep("Hijri reminder", () => this.checkHijriMonthReminder(now));
    } finally {
      window.clearTimeout(this.minuteTimer);
      if (!this.unloaded) {
        this.minuteTimer = window.setTimeout(() => this.tick(), 60_000 - Date.now() % 60_000 + 50);
      }
    }
  }

  checkNotifications(now = new Date()): void {
    if (!this.schedule || !this.settings.notificationsEnabled) return;
    const timeZone = this.schedule.timezone;
    const nowDateKey = locationDateKey(now, timeZone);
    const nowMinute = minutesAtLocation(now, timeZone);
    const events = this.getConfiguredEvents();
    const pending: Array<{ key: string; message: string }> = [];
    const remember = (key: string, message: string): void => {
      pending.push({ key, message });
    };
    let resolveNext: ReturnType<typeof createNextOccurrenceResolver> | null = null;
    let nowMinuteIndex: number | null = null;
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
        if (resolveNext === null) resolveNext = createNextOccurrenceResolver(now, timeZone);
        const target = resolveNext(eventMinute);
        if (nowMinuteIndex === null) nowMinuteIndex = localMinuteIndex(now, timeZone);
        if (localMinuteIndex(target, timeZone) - nowMinuteIndex === lead) {
          remember(
            locationDateKey(target, timeZone) + "|before-" + lead + "|" + event.kind + "|" + event.name + "|" + event.time,
            lead + " minute" + (lead === 1 ? "" : "s") + " until " + event.name + " (" + displayClock(event.time, this.settings.use24HourTime) + ")",
          );
        }
      }
    }
    this.collectSpecialDayMessages(remember);
    if (pending.length === 0) return;
    const ledger = new NotificationLedger(this.settings.notifiedTimeKeys || []);
    for (const item of pending) ledger.remember(item.key, item.message);
    const notifications = ledger.notifications;
    if (notifications.length === 0) return;
    this.settings.notifiedTimeKeys = ledger.keys();
    void this.settingsWriter.flush().catch((error: unknown) => console.error("Couldn't save notification history.", error));
    new Notice(notifications.join("\n"), 10_000);
    if (this.settings.notificationSound) this.playNotificationSound();
  }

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

      const key = specialDayNoticeKey(this.schedule.hijriNumeric, definition.id);
      if (!key) continue;
      remember(
        key,
        specialDayNotice(definition, day, HIJRI_MONTH_NAMES[month - 1]),
      );
    }
  }

  private checkHijriMonthReminder(now = new Date()): void {
    if (!this.schedule) return;
    const key = shouldShowHijriMonthReminder(
      this.schedule.hijriNumeric,
      Math.floor(minutesAtLocation(now, this.schedule.timezone) / 60),
      this.settings.newHijriMonthReminder,
      this.settings.lastHijriMonthReminderKey,
    );
    if (!key) return;
    this.settings.lastHijriMonthReminderKey = key;
    void this.persistSettings();
    this.showHijriMonthReminder();
  }

  private showHijriMonthReminder(): void {

    const reminderMessage =
      "New Hijri " +
      "Month has started. Did you update the Hijri " +
      "Offset according to the local moon sighting?";
    const notice = new Notice(reminderMessage, 0);

    const legacy = notice as unknown as { messageEl?: HTMLElement; noticeEl?: HTMLElement };
    const noticeContent = legacy.messageEl ?? legacy.noticeEl;
    if (!noticeContent) {
      new Notice(reminderMessage, 10_000);
      return;
    }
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

  private getConfiguredEvents(): TimelineEvent[] {
    if (!this.schedule) return [];
    const cached = this.eventsCache;
    if (cached && cached.schedule === this.schedule && cached.revision === this.settingsRevision) return cached.events;
    const events = buildConfiguredEvents(this.schedule, this.settings);
    this.eventsCache = { schedule: this.schedule, revision: this.settingsRevision, events };
    return events;
  }

  private showStatusMessage(message: string): void {
    if (!this.statusBar) return;
    resetStatusTemplate(this.statusBar);
    this.statusBar.setText(message);
    if (this.lastStatusTooltip) {
      this.statusBar.title = "";
      this.lastStatusTooltip = "";
    }
  }

  renderStatus(now = new Date()): void {
    if (!this.statusBar || !this.settings.statusBarVisible) return;
    if (!this.schedule) {
      if (!this.settings.coordinates) this.showStatusMessage("Salah: set location");
      else if (this.loadingLocation) this.showStatusMessage("Salah: finding location…");
      else if (this.scheduleError) this.showStatusMessage("Salah: times unavailable");
      else this.showStatusMessage("Salah: loading times…");
      return;
    }
    const events = this.getConfiguredEvents();
    const next = this.nextEventTracker.next(events, now, this.schedule.timezone);
    if (!next) {
      this.showStatusMessage("Salah: no upcoming time");
      return;
    }
    const template = this.settings.statusTemplate || DEFAULTS.statusTemplate;
    const minutesLeft = Math.floor(next.delta / 60_000);
    let color = this.settings.countdownNormalUsesTheme ? "" : this.settings.countdownNormalColor;
    if (minutesLeft <= this.settings.countdownRedMinutes) color = this.settings.countdownRedColor;
    else if (minutesLeft < this.settings.countdownNormalMinutes) color = this.settings.countdownOrangeColor;
    renderStatusTemplate(this.statusBar, template, next, this.schedule, color, this.settings.use24HourTime);
    const cachedTooltip = this.tooltipCache;
    let tooltip: string;
    if (cachedTooltip && cachedTooltip.schedule === this.schedule && cachedTooltip.revision === this.settingsRevision) {
      tooltip = cachedTooltip.text;
    } else {
      tooltip = scheduleLines(this.schedule, events, this.settings).join("\n");
      this.tooltipCache = { schedule: this.schedule, revision: this.settingsRevision, text: tooltip };
    }
    if (tooltip !== this.lastStatusTooltip) {
      this.statusBar.title = tooltip;
      this.lastStatusTooltip = tooltip;
    }
  }

  executeCommand(commandId: string): boolean {
    const fullId = this.manifest.id + ":" + commandId;
    if (this.app.commands.executeCommandById(fullId)) return true;
    new Notice("Command unavailable: " + fullId, 10_000);
    return false;
  }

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
      if (!this.settings.coordinates) new Notice("Prayer schedule unavailable. Set a location in plugin settings.", 10_000);
      else new Notice("Prayer times are not available yet. Check your connection and try again.", 10_000);
      return;
    }
    this.closeScheduleModal();
    const modal = new ScheduleModal(
      this.app,
      this.schedule,
      this.getConfiguredEvents(),
      this.settings,
      (commandId) => this.executeCommand(commandId),
      () => {
        if (this.scheduleModal === modal) this.scheduleModal = null;
      },
    );
    this.scheduleModal = modal;
    modal.open();
  }
}

class ScheduleModal extends Modal {
  constructor(
    app: App,
    private readonly schedule: Schedule,
    private readonly events: TimelineEvent[],
    private readonly settings: Settings,
    private readonly executeCommand: ExecuteCommand,
    private readonly onClosed?: () => void,
  ) {
    super(app);
  }

  onClose(): void {
    super.onClose();
    this.onClosed?.();
  }

  onOpen(): void {
    this.contentEl.addClass("salah-schedule-modal");
    createIconHeading(this.contentEl, "clock", "Prayer times");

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
      label.setAttr("aria-label", prayerDisplayName(prayer.name));
      row.createEl("td", { cls: "salah-schedule-colon", text: ":" });
      row.createEl("td", { cls: "salah-schedule-prayer-time", text: displayClock(prayer.time, use24Hour) });
      const iqama = this.events.find((event) => event.kind === "iqama" && event.name === iqamaEventName(prayer.name));
      row.createEl("td", {
        cls: "salah-schedule-iqama-time",
        text: "[" + (iqama ? displayClock(iqama.time, use24Hour) : "—") + "]",
      });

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

    const actions = this.contentEl.createDiv({ cls: "salah-schedule-actions" });

    addButtonIcon(new ButtonComponent(actions).setButtonText("Update Iqama times"), "clock").onClick(() => this.executeCommand("edit-iqama-times"));
    addButtonIcon(new ButtonComponent(actions).setButtonText("Set Hijri offset"), "calendar-plus").onClick(() => this.executeCommand("set-hijri-offset"));
    addButtonIcon(new ButtonComponent(actions).setButtonText("View calendar"), "calendar-days").onClick(() => this.executeCommand("open-prayer-calendar"));
  }
}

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
    let lastValid = rule.time;
    const input = new TextComponent(inputSlot).setPlaceholder("Hh:mm").setValue(rule.time).onChange((value) => {
      if (parseTime(value) !== null) {
        lastValid = value;
        onChange({ mode: "fixed", time: value });
      }
    }).inputEl;
    input.addEventListener("blur", () => {
      if (parseTime(input.value) !== null) return;
      if (input.value.trim()) new Notice("Enter a time in hh:mm format.", 10_000);
      input.value = lastValid;
    });
    new ButtonComponent(buttons).setIcon("clock").setTooltip("Choose time").onClick(() => {
      const initial = parseTime(input.value) !== null ? input.value : lastValid;
      new TimePickerModal(app, initial, (value) => {
        lastValid = value;
        onChange({ mode: "fixed", time: value });
        input.value = value;
      }).open();
    });
    return;
  }
  let lastValid = rule.minutes;
  const input = new TextComponent(inputSlot).setPlaceholder("Minutes").setValue(String(rule.minutes)).onChange((value) => {
    const minutes = parseIntegerInput(value, MIN_IQAMA_OFFSET_MINUTES, MAX_IQAMA_OFFSET_MINUTES);
    if (minutes !== null) {
      lastValid = minutes;
      onChange({ mode: "offset", minutes });
    }
  }).inputEl;
  input.addEventListener("blur", () => {
    if (parseIntegerInput(input.value, MIN_IQAMA_OFFSET_MINUTES, MAX_IQAMA_OFFSET_MINUTES) !== null) return;
    if (input.value.trim()) new Notice(`Enter whole minutes from ${MIN_IQAMA_OFFSET_MINUTES} to ${MAX_IQAMA_OFFSET_MINUTES}.`, 10_000);
    input.value = String(lastValid);
  });
  const step = (amount: number): void => {
    const current = parseIntegerInput(input.value, MIN_IQAMA_OFFSET_MINUTES, MAX_IQAMA_OFFSET_MINUTES) ?? lastValid;
    const minutes = Math.max(MIN_IQAMA_OFFSET_MINUTES, Math.min(MAX_IQAMA_OFFSET_MINUTES, current + amount));
    lastValid = minutes;
    input.value = String(minutes);
    onChange({ mode: "offset", minutes });
  };
  new ButtonComponent(buttons).setIcon("minus").setTooltip("Decrease offset by one minute").onClick(() => step(-1));
  new ButtonComponent(buttons).setIcon("plus").setTooltip("Increase offset by one minute").onClick(() => step(1));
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

class IqamaEditorModal extends Modal {
  private readonly workingIqama: Record<string, IqamaRule>;
  private readonly workingJumuah: JumuahSettings;
  private rerenderTimer = 0;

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

  onClose(): void {
    window.clearTimeout(this.rerenderTimer);
    this.rerenderTimer = 0;
    super.onClose();
  }

  private scheduleRerender(): void {
    window.clearTimeout(this.rerenderTimer);
    this.rerenderTimer = window.setTimeout(() => {
      this.rerenderTimer = 0;
      if (this.modalEl.isConnected) this.render();
    }, 0);
  }

  render(): void {
    const scrollTop = this.contentEl.scrollTop;
    this.contentEl.empty();
    createIconHeading(this.contentEl, "alarm-clock", "Update Iqama times");
    this.contentEl.createEl("p", { text: "Set each time as disabled, a fixed time, or minutes offset from its prayer or the other Jumu'ah time." });
    new Setting(this.contentEl)
      .setName("Jumu'ah support")
      .setDesc("Show Friday Khutbah and Jumu'ah Iqama times alongside Dhuhr. Disable this if you do not attend Jumu'ah.")
      .addToggle((toggle) => toggle.setValue(this.workingJumuah.enabled).onChange((value) => {
        this.workingJumuah.enabled = value;
        this.scheduleRerender();
      }));

    renderIqamaTable(this.app, this.contentEl, this.workingIqama, this.workingJumuah, {
      iqama: (prayer, rule, rerender) => {
        this.workingIqama[prayer] = rule;
        if (rerender) this.scheduleRerender();
      },
      jumuah: (key, rule, rerender) => {
        this.workingJumuah[key] = rule;
        if (rerender) this.scheduleRerender();
      },
    });

    new Setting(this.contentEl)
      .addButton((button) => addButtonIcon(button.setButtonText("Save all Iqama times").setCta(), "save").onClick(() => {
        this.onSave({ iqama: this.workingIqama, jumuah: this.workingJumuah });
        this.close();
      }))
      .addButton((button) => addButtonIcon(button.setButtonText("Cancel"), "x").onClick(() => this.close()));
    this.contentEl.scrollTop = scrollTop;
  }
}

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
    let minuteNodes: HTMLElement[] = [];
    const itemsIn = (element: HTMLElement): HTMLElement[] => element === hours ? hourNodes : minuteNodes;
    const updateSelection = (list: HTMLElement[], selected: number): void =>
      list.forEach((item, index) => item.toggleClass("is-selected", index === selected));
    const nearestIndex = (element: HTMLElement): number => {
      const count = itemsIn(element).length;
      return timeWheelIndexFromScroll(element.scrollTop, TIME_WHEEL_ROW_HEIGHT, count);
    };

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
      minuteNodes.push(option);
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
    });
    renderHours();
    syncPeriod();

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

function addToggleSetting(container: HTMLElement, name: string, desc: string | null, value: boolean, onChange: (value: boolean) => void): void {
  const setting = new Setting(container).setName(name);
  if (desc) setting.setDesc(desc);
  setting.addToggle(toggle => toggle.setValue(value).onChange(onChange));
}

function addTextSetting(container: HTMLElement, name: string, desc: string | null, value: string, placeholder: string | null, onChange: (value: string) => void): Setting {
  const setting = new Setting(container).setName(name);
  if (desc) setting.setDesc(desc);
  setting.addText(text => {
    if (placeholder !== null) text.setPlaceholder(placeholder);
    text.setValue(value).onChange(onChange);
  });
  return setting;
}

function addButtonSetting(container: HTMLElement, name: string, desc: string, buttonText: string, icon: IconName, onClick: () => void): void {
  new Setting(container)
    .setName(name)
    .setDesc(desc)
    .addButton(button => addButtonIcon(button.setButtonText(buttonText), icon).onClick(onClick));
}

const COLOR_DEFAULTS: Record<ColorSettingKey, string> = {
  countdownRedColor: "#dc5082",
  countdownOrangeColor: "#ffa500",
  countdownNormalColor: "#cdd6f4",
};

class SalahSettingsTab extends PluginSettingTab {
  private activeTab: SettingsTabId = "location";
  private scrollFrame = 0;

  constructor(app: App, private readonly plugin: SalahPlugin) {
    super(app, plugin);
  }

  refreshAtCurrentScroll(): void {
    this.renderSettings(false);
  }

  getSettingDefinitions(): SettingDefinitionItem[] {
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

    if (this.scrollFrame) window.cancelAnimationFrame(this.scrollFrame);
    this.scrollFrame = window.requestAnimationFrame(() => {
      this.scrollFrame = 0;
      if (pane && container.isConnected) pane.scrollTop = top;
    });
  }

  private renderLocationSettings(container: HTMLElement): void {
    const settings = this.plugin.settings;
    let latitude = settings.coordinates?.latitude ?? Number.NaN;
    let longitude = settings.coordinates?.longitude ?? Number.NaN;
    let locationName = settings.locationName;
    const rerenderIfActive = (tab: SettingsTabId): void => {
      if (this.activeTab === tab) this.refreshAtCurrentScroll();
    };
    new Setting(container)
      .setName("Current location")
      .setDesc(`${locationName || "No location detected yet."}; detect, search, or save coordinates below.`)
      .addButton(button => addButtonIcon(button.setButtonText("Detect location"), "locate-fixed").onClick(() => {
        const tab = this.activeTab;
        void this.plugin.detectAgain(false).then(() => rerenderIfActive(tab));
      }))
      .addButton(button => addButtonIcon(button.setButtonText("Choose location"), "map-pin").onClick(() => {
        const tab = this.activeTab;
        this.plugin.openLocationPicker(() => rerenderIfActive(tab));
      }))
      .addButton(button => addButtonIcon(button.setButtonText("Save coordinates"), "save").onClick(() => {
        const tab = this.activeTab;
        void this.plugin.setLocation({ latitude, longitude }, locationName || "Manual location").then(() => rerenderIfActive(tab));
      }));
    const initialCoordinates = settings.coordinates;
    addTextSetting(container, "Latitude", "Latitude −90 to 90; for example, 40.7128.", initialCoordinates ? String(latitude) : "", "e.g. 40.7128", value => { latitude = parseCoordinateInput(value); });
    addTextSetting(container, "Longitude", "Longitude −180 to 180; west is negative. For example, −74.0060.", initialCoordinates ? String(longitude) : "", "e.g. -74.0060", value => { longitude = parseCoordinateInput(value); });
    addTextSetting(container, "Location name", null, locationName, null, value => { locationName = value; });
  }

  private renderPrayerSettings(container: HTMLElement): void {
    const settings = this.plugin.settings;
    new Setting(container).setName("Prayer times and Hijri date").setHeading();
    new Setting(container)
      .setName("Calculation method")
      .setDesc("Choose your local prayer-time convention.")
      .addDropdown(dropdown => {
        for (const method of CALCULATION_METHODS) dropdown.addOption(String(method.id), method.label);
        dropdown.setValue(String(settings.calculationMethod)).onChange(value => {
          settings.calculationMethod = Number(value);
          void this.plugin.saveAndRefresh();
        });
      });
    new Setting(container)
      .setName("High-latitude adjustment")
      .setDesc("Use a night-fraction rule when Fajr or Isha is missing or extreme in summer.")
      .addDropdown(dropdown => dropdown
        .addOption("0", "None").addOption("1", "Middle of the night").addOption("2", "One-seventh of the night").addOption("3", "Angle-based")
        .setValue(String(settings.latitudeAdjustmentMethod))
        .onChange(value => {
          settings.latitudeAdjustmentMethod = Number(value);
          void this.plugin.saveAndRefresh();
        }));
    let hijriInput: HTMLInputElement | null = null;
    const changeHijriOffset = (amount: number): void => {
      const typed = hijriInput ? parseIntegerInput(hijriInput.value, -30, 30) : null;
      const offset = (typed ?? settings.hijriOffset) + amount;
      if (Math.abs(offset) > 30) return;
      settings.hijriOffset = offset;
      if (hijriInput) hijriInput.value = String(offset);
      void this.plugin.saveAndRefresh();
    };
    new Setting(container)
      .setName("Hijri offset (days)")
      .addText(text => {
        hijriInput = text.inputEl;
        text.setValue(String(settings.hijriOffset)).onChange(value => {
          const offset = parseIntegerInput(value, -30, 30);
          if (offset === null) return;
          settings.hijriOffset = offset;
          this.plugin.queueSettingsChange(true);
        });
      })
      .addButton(button => button.setIcon("minus").setTooltip("Decrease Hijri offset by one day").onClick(() => changeHijriOffset(-1)))
      .addButton(button => button.setIcon("plus").setTooltip("Increase Hijri offset by one day").onClick(() => changeHijriOffset(1)));
    new Setting(container)
      .setName("Prayer time offsets (minutes)")
      .setDesc("Adjust fetched provider times per prayer. Positive values delay a prayer; negative values advance it.")
      .setHeading();
    for (const prayer of ["Fajr", "Sunrise", "Dhuhr", "Asr", "Maghrib", "Isha"]) {
      addTextSetting(container, prayer + " offset", "Minutes added to the online provider time.", String(settings.prayerTimeOffsets?.[prayer] ?? 0), "0", value => {
        const offset = parseIntegerInput(value, -180, 180);
        if (offset === null) return;
        settings.prayerTimeOffsets = { ...settings.prayerTimeOffsets, [prayer]: offset };
        this.plugin.queueSettingsChange(true);
      });
    }
    new Setting(container)
      .setName("Hijri rollover")
      .setDesc("Use the location's sunset or local midnight.")
      .addDropdown(dropdown => dropdown
        .addOption("maghrib", "After sunset").addOption("midnight", "At midnight")
        .setValue(settings.hijriRollover)
        .onChange(value => {
          settings.hijriRollover = value as Settings["hijriRollover"];
          void this.plugin.saveAndRefresh();
        }));
  }

  private renderCalendarSettings(container: HTMLElement): void {
    new Setting(container).setName("Calendar").setHeading();
    new Setting(container)
      .setName("Default calendar month style")
      .setDesc("Default month style for the calendar.")
      .addDropdown(dropdown => dropdown
        .addOption("hijri", "Hijri months").addOption("gregorian", "Gregorian months")
        .setValue(this.plugin.settings.calendarMonthStyle)
        .onChange(value => {
          this.plugin.settings.calendarMonthStyle = value as Settings["calendarMonthStyle"];
          void this.plugin.persistSettings();
        }));
    addButtonSetting(container, "Calendar highlights", "Choose special Islamic days, fasting days, Jumu'ah, individual weekdays, and colours.", "Configure highlights…", "palette", () => this.openCalendarHighlights());
  }

  private renderStatusBarSettings(container: HTMLElement): void {
    const settings = this.plugin.settings;
    new Setting(container).setName("Status bar").setHeading();
    addToggleSetting(container, "Show status bar item", "Show or hide the status-bar countdown.", settings.statusBarVisible, value => {
      settings.statusBarVisible = value;
      this.plugin.applyStatusBarVisibility();
      void this.plugin.persistSettings();
    });
    const templateSetting = new Setting(container)
      .setName("Status bar template")
      .setDesc("Tokens: {next}, {time}, {countdown}, {hijri}, {hijri:month}, {hijri:long}, {location}.")
      .addTextArea(text => {
        text.setPlaceholder(DEFAULTS.statusTemplate).setValue(settings.statusTemplate || DEFAULTS.statusTemplate).onChange(value => {
          settings.statusTemplate = value;
          this.plugin.queueSettingsChange(false);
        });
        text.inputEl.rows = 3;
        text.inputEl.addClass("salah-template-input");
      });
    templateSetting.settingEl.addClass("salah-template-setting");
    new Setting(container).setName("Countdown colors").setHeading();
    addTextSetting(container, "Red countdown threshold (minutes)", "Red countdown threshold in minutes. Default: 5.", String(settings.countdownRedMinutes), null, value => this.updateMinutes(value, "countdownRedMinutes", 1, 1440));
    addTextSetting(container, "Orange countdown threshold (minutes)", "Orange applies below this value; normal color applies above. Default: 20.", String(settings.countdownNormalMinutes), null, value => this.updateMinutes(value, "countdownNormalMinutes", 1, 1440));
    this.addColorSetting(container, "Red countdown color", "countdownRedColor");
    this.addColorSetting(container, "Orange countdown color", "countdownOrangeColor");
    this.addColorSetting(container, "Normal countdown color", "countdownNormalColor");
    addToggleSetting(container, "Use Obsidian theme for normal countdown color", null, settings.countdownNormalUsesTheme, value => {
      settings.countdownNormalUsesTheme = value;
      void this.plugin.persistSettings();
    });
  }

  private renderNotificationSettings(container: HTMLElement): void {
    const settings = this.plugin.settings;
    new Setting(container).setName("Notifications").setHeading();
    addToggleSetting(container, "Prayer time notifications", "Notify when enabled events occur.", settings.notificationsEnabled, value => {
      settings.notificationsEnabled = value;
      void this.plugin.persistSettings();
    });
    addToggleSetting(container, "Play notification sound", "Play a tone with notifications.", settings.notificationSound, value => {
      settings.notificationSound = value;
      void this.plugin.persistSettings();
    });
    new Setting(container)
      .setName("Notification volume")
      .addSlider(slider => slider.setLimits(0, 100, 5).setValue(settings.notificationVolume).onChange(value => {
        settings.notificationVolume = value;
        this.plugin.queueSettingsChange(false);
      }))
      .addButton(button => addButtonIcon(button.setButtonText("Test sound"), "volume-2").onClick(() => this.plugin.playNotificationSound()));
    addButtonSetting(container, "Per-event notification settings", "Choose at-time and advance alerts for each event.", "Configure events…", "bell-ring", () => this.openEventNotificationSettings());
    addToggleSetting(container, "New Hijri month reminder", "Ask after 3 am on the first day of a new Hijri month whether to update the Hijri offset.", settings.newHijriMonthReminder, value => {
      settings.newHijriMonthReminder = value;
      void this.plugin.persistSettings();
    });
    addTextSetting(container, "Prayer/custom time advance notification (minutes)", "Minutes before prayer or custom events; 0 disables.", String(settings.prayerReminderMinutes), "0", value => this.updateMinutes(value, "prayerReminderMinutes"));
    addTextSetting(container, "Iqama advance notification (minutes)", "Minutes before Iqama; 0 disables.", String(settings.iqamaReminderMinutes), "0", value => this.updateMinutes(value, "iqamaReminderMinutes"));
  }

  private renderOtherSettings(container: HTMLElement): void {
    const settings = this.plugin.settings;
    new Setting(container).setName("Other").setHeading();
    addTextSetting(container, "Refresh interval (minutes)", `Minutes between automatic refreshes (${MIN_REFRESH_MINUTES}–${MAX_REFRESH_MINUTES}).`, String(settings.refreshMinutes), null, value => {
      const minutes = parseIntegerInput(value, MIN_REFRESH_MINUTES, MAX_REFRESH_MINUTES);
      if (minutes === null) return;
      settings.refreshMinutes = minutes;
      this.plugin.queueSettingsChange(true);
    });
    addToggleSetting(container, "Use 24-hour time", "Use 24-hour time in the status bar and schedule.", settings.use24HourTime, value => {
      settings.use24HourTime = value;
      void this.plugin.persistSettings(true);
    });
  }

  openEventNotificationSettings(): void {
    const events = this.plugin.schedule
      ? buildConfiguredEvents(this.plugin.schedule, this.plugin.settings)
      : buildFallbackEvents(this.plugin.settings);
    if (this.plugin.settings.jumuah.enabled) {
      if (!events.some(event => eventNotificationKey(event) === "prayer|Khutbah")) events.push({ name: "Khutbah", time: "00:00", kind: "prayer" });
      if (!events.some(event => eventNotificationKey(event) === "iqama|Jumu'ah Iqama")) events.push({ name: "Jumu'ah Iqama", time: "00:00", kind: "iqama" });
    }
    new EventNotificationModal(this.app, events, this.plugin.settings.eventNotifications, updated => {
      this.plugin.settings.eventNotifications = updated;
      void this.plugin.persistSettings();
    }).open();
  }

  openCalendarHighlights(): void {
    new CalendarHighlightsModal(this.app, this.plugin.settings.calendarHighlights, updated => {
      this.plugin.settings.calendarHighlights = updated;
      void this.plugin.persistSettings();
    }).open();
  }

  updateMinutes(value: string, key: NumericSettingKey, min = 0, max = 1439): void {
    const minutes = parseIntegerInput(value, min, max);
    if (minutes === null) return;
    this.plugin.settings[key] = minutes;
    this.plugin.queueSettingsChange(false);
  }

  addColorSetting(container: HTMLElement, label: string, key: ColorSettingKey): void {
    new Setting(container)
      .setName(label)
      .addColorPicker(picker => picker.setValue(this.plugin.settings[key] || COLOR_DEFAULTS[key]).onChange(color => {
        this.plugin.settings[key] = color;
        this.plugin.queueSettingsChange(false);
      }));
  }

  addCustomTimes(container: HTMLElement): void {
    new Setting(container).setName("Custom daily times").setHeading();
    container.createEl("p", { text: "Add daily reminders or custom events in 24-hour time." });
    let name = "";
    let time = "";
    new Setting(container)
      .setName("Add custom time")
      .addText(text => text.setPlaceholder("Name (e.g. Evening)").onChange(value => { name = value; }))
      .addText(text => {
        text.setPlaceholder("Hh:mm").onChange(value => { time = value; });
        text.inputEl.addClass("salah-new-custom-time");
      })
      .addButton(button => button.setIcon("clock").setTooltip("Choose time").onClick(() => {
        new TimePickerModal(this.app, time || "00:00", value => {
          time = value;
          const input = container.querySelector<HTMLInputElement>(".salah-new-custom-time");
          if (input) input.value = value;
        }).open();
      }))
      .addButton(button => addButtonIcon(button.setButtonText("Add"), "plus").onClick(() => {
        const cleanName = name.trim();
        if (!cleanName || parseTime(time) === null) {
          new Notice("Enter a name and a valid time in hh:mm format.", 10_000);
          return;
        }
        this.plugin.settings.customTimes.push({ name: cleanName, time });
        void this.plugin.persistSettings(true);
        this.refreshAtCurrentScroll();
      }));
    for (const [index, event] of this.plugin.settings.customTimes.entries()) {
      new Setting(container)
        .setName(event.name)
        .setDesc(displayClock(event.time, this.plugin.settings.use24HourTime))
        .addButton(button => addButtonIcon(button.setButtonText("Remove"), "trash-2").onClick(() => {
          this.plugin.settings.customTimes.splice(index, 1);
          void this.plugin.persistSettings(true);
          this.refreshAtCurrentScroll();
        }));
    }
  }

  addIqamaSettings(container: HTMLElement): void {
    new Setting(container).setName("Iqama times").setHeading();
    container.createEl("p", { text: "Choose a fixed time or offset; negative offsets are allowed." });
    addToggleSetting(container, "Jumu'ah support", "Show Friday Khutbah and Jumu'ah Iqama times alongside Dhuhr. Disable this if you do not attend Jumu'ah.", this.plugin.settings.jumuah.enabled, value => {
      this.plugin.settings.jumuah.enabled = value;
      void this.plugin.persistSettings(true);
      window.setTimeout(() => {
        if (container.isConnected) this.refreshAtCurrentScroll();
      }, 0);
    });
    const update = (rerender: boolean): void => {
      this.plugin.queueSettingsChange(false, true);
      if (rerender) window.setTimeout(() => {
        if (container.isConnected) this.refreshAtCurrentScroll();
      }, 0);
    };
    renderIqamaTable(this.app, container, this.plugin.settings.iqama, this.plugin.settings.jumuah, {
      iqama: (prayer, rule, rerender) => {
        this.plugin.settings.iqama[prayer] = rule;
        update(rerender);
      },
      jumuah: (key, rule, rerender) => {
        this.plugin.settings.jumuah[key] = rule;
        update(rerender);
      },
    });
  }
}
