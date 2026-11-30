import { App, Modal, Setting } from "obsidian";
import { addButtonIcon, createIconHeading } from "./ui-icons";
import type { CalendarHighlightSettings } from "./types";
import {
  DEFAULT_HIGHLIGHT_COLORS,
  SPECIAL_HIGHLIGHT_OPTIONS,
  WEEKDAY_NAMES,
} from "./islamic-events";

/**
 * Colour, category, and weekday controls for the calendar.
 *
 * Kept in a modal so the main settings page stays short; the working copy is
 * only persisted when "Save" is pressed, matching the Iqama editor.
 */
export class CalendarHighlightsModal extends Modal {
  private readonly updated: CalendarHighlightSettings;

  constructor(
    app: App,
    current: CalendarHighlightSettings,
    private readonly onSave: (updated: CalendarHighlightSettings) => void,
  ) {
    super(app);
    this.updated = {
      ...current,
      specialEvents: { ...current.specialEvents },
      weekdays: { ...current.weekdays },
      colors: { ...current.colors },
    };
  }

  onOpen(): void {
    this.modalEl.addClass("salah-highlights-modal");
    this.render();
  }

  private render(): void {
    this.contentEl.empty();
    createIconHeading(this.contentEl, "palette", "Calendar highlights");
    this.contentEl.createEl("p", { text: "Choose which days to highlight and the colour used in the calendar." });

    const scroll = this.contentEl.createDiv({ cls: "salah-highlight-scroll" });

    new Setting(scroll)
      .setName("Special Islamic days")
      .setDesc("Ashura, Ramadan, the last 10 nights, Eid, Arafah, Dhu al-Hijjah, Tashreeq, and holy-month starts.")
      .addToggle((toggle) => toggle.setValue(this.updated.special).onChange((value) => {
        this.updated.special = value;
      }));
    for (const option of SPECIAL_HIGHLIGHT_OPTIONS) {
      this.colourRow(scroll, option.id, option.label, this.updated.specialEvents[option.id] !== false, (enabled) => {
        this.updated.specialEvents[option.id] = enabled;
      });
    }

    new Setting(scroll).setName("Other categories").setHeading();
    this.colourRow(scroll, "jummah", "Jumu'ah (Fridays)", this.updated.jummah, (enabled) => {
      this.updated.jummah = enabled;
    });
    this.colourRow(scroll, "weekly", "Weekly fasting (Mondays and Thursdays)", this.updated.weekly, (enabled) => {
      this.updated.weekly = enabled;
    });
    this.colourRow(scroll, "monthly", "Monthly fasting (Ayyam al-Bid, 13–15)", this.updated.monthly, (enabled) => {
      this.updated.monthly = enabled;
    });

    new Setting(scroll).setName("Individual weekdays").setHeading();
    WEEKDAY_NAMES.forEach((name, weekday) => {
      const id = "weekday-" + weekday;
      this.colourRow(scroll, id, name, this.updated.weekdays[String(weekday)] === true, (enabled) => {
        this.updated.weekdays[String(weekday)] = enabled;
      });
    });

    new Setting(this.contentEl)
      .addButton((button) => addButtonIcon(button.setButtonText("Save").setCta(), "save").onClick(() => {
        this.onSave(this.updated);
        this.close();
      }))
      .addButton((button) => addButtonIcon(button.setButtonText("Cancel"), "x").onClick(() => this.close()));
  }

  /** One toggle with its colour picker immediately beside it. */
  private colourRow(
    parent: HTMLElement,
    id: string,
    label: string,
    checked: boolean,
    onChange: (enabled: boolean) => void,
  ): void {
    new Setting(parent)
      .setName(label)
      .addToggle((toggle) => toggle.setValue(checked).onChange(onChange))
      .addColorPicker((picker) => picker
        .setValue(this.updated.colors[id] || DEFAULT_HIGHLIGHT_COLORS[id] || "#89b4fa")
        .onChange((color) => {
          this.updated.colors[id] = color;
        }));
  }
}
