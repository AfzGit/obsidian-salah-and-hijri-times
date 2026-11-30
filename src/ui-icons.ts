import { setIcon } from "obsidian";
import type { ButtonComponent, IconName } from "obsidian";

/**
 * Add a Lucide icon before a button's text without erasing the label.
 * `ButtonComponent.setIcon()` replaces the whole button content, so text
 * buttons must use this helper instead.
 */
export function addButtonIcon(button: ButtonComponent, icon: IconName): ButtonComponent {
  const iconEl = button.buttonEl.createSpan({ cls: "salah-button-icon" });
  setIcon(iconEl, icon);
  button.buttonEl.prepend(iconEl);
  button.buttonEl.addClass("salah-button-with-icon");
  return button;
}

/** Add a decorative inline icon that inherits the surrounding text colour. */
export function addInlineIcon(parent: HTMLElement, icon: IconName): HTMLElement {
  const iconEl = parent.createSpan({ cls: "salah-inline-icon" });
  setIcon(iconEl, icon);
  return iconEl;
}

/** Create an accent-coloured icon heading used by the plugin's modals. */
export function createIconHeading(parent: HTMLElement, icon: IconName, text: string): HTMLElement {
  const heading = parent.createEl("h2", { cls: "salah-icon-heading" });
  addInlineIcon(heading, icon);
  heading.createSpan({ text });
  return heading;
}
