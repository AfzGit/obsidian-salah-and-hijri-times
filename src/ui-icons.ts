import { setIcon } from "obsidian";
import type { ButtonComponent, IconName } from "obsidian";

export function addButtonIcon(button: ButtonComponent, icon: IconName): ButtonComponent {
  const iconEl = button.buttonEl.createSpan({ cls: "salah-button-icon" });
  setIcon(iconEl, icon);
  button.buttonEl.prepend(iconEl);
  button.buttonEl.addClass("salah-button-with-icon");
  return button;
}

export function addInlineIcon(parent: HTMLElement, icon: IconName): HTMLElement {
  const iconEl = parent.createSpan({ cls: "salah-inline-icon" });
  setIcon(iconEl, icon);
  return iconEl;
}

export function createIconHeading(parent: HTMLElement, icon: IconName, text: string): HTMLElement {
  const heading = parent.createEl("h2", { cls: "salah-icon-heading" });
  addInlineIcon(heading, icon);
  heading.createSpan({ text });
  return heading;
}
