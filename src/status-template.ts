import type { Schedule } from "./types";
import { countdown, formatClock, parseTime } from "./time";
import type { UpcomingEvent } from "./time";

const TOKEN = /\{([a-z]+(?::[a-z/]+)?)\}/gi;

/** Parse once instead of running the same regex twice in a ternary. */
function formatTimeOrClock(value: string, use24Hour: boolean): string {
  const minutes = parseTime(value);
  return minutes === null ? value : formatClock(minutes, use24Hour);
}

/** Render user-authored text safely and color only countdown tokens. */
export function renderStatusTemplate(
  container: HTMLElement,
  template: string,
  next: UpcomingEvent,
  schedule: Schedule,
  countdownColor: string,
  use24Hour = false,
): void {
  const values: Record<string, string> = {
    next: next.name,
    time: formatTimeOrClock(next.time, use24Hour),
    countdown: countdown(next.delta),
    hijri: schedule.hijriNumeric,
    "hijri:dd/mm/yyyy": schedule.hijriNumeric,
    "hijri:month": schedule.hijriMonth,
    "hijri:long": schedule.hijriDate,
    location: schedule.locationName,
  };

  const fragment = createFragment();
  const textDocument = container.ownerDocument;
  let offset = 0;
  TOKEN.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = TOKEN.exec(template)) !== null) {
    const index = match.index;
    fragment.append(textDocument.createTextNode(template.slice(offset, index)));
    const key = match[1].toLowerCase();
    const value = values[key];
    if (value === undefined) {
      fragment.append(textDocument.createTextNode(match[0]));
    } else if (key === "countdown") {
      const countdownNode = createSpan({ cls: "salah-hijri-countdown", text: value });
      countdownNode.style.setProperty("--salah-countdown-color", countdownColor);
      fragment.append(countdownNode);
    } else {
      fragment.append(textDocument.createTextNode(value));
    }
    offset = index + match[0].length;
  }
  fragment.append(textDocument.createTextNode(template.slice(offset)));
  container.replaceChildren(fragment);
}
