import type { Schedule } from "./types";
import { countdown, formatClockText } from "./time";
import type { UpcomingEvent } from "./time";

const TOKEN = /\{([a-z]+(?::[a-z/]+)?)\}/gi;
const TOKEN_KEYS = new Set([
  "next",
  "time",
  "countdown",
  "hijri",
  "hijri:dd/mm/yyyy",
  "hijri:month",
  "hijri:long",
  "location",
]);

interface TokenBinding {
  key: string;
  node: Text | HTMLElement;
  last: string;
}

interface RenderState {
  template: string;
  use24Hour: boolean;
  nodes: Node[];
  tokens: TokenBinding[];
}

const states = new WeakMap<HTMLElement, RenderState>();

function buildState(container: HTMLElement, template: string, use24Hour: boolean): RenderState {
  const textDocument = container.ownerDocument;
  const fragment = textDocument.createDocumentFragment();
  const nodes: Node[] = [];
  const tokens: TokenBinding[] = [];
  const appendText = (text: string): void => {
    if (!text) return;
    const node = textDocument.createTextNode(text);
    fragment.append(node);
    nodes.push(node);
  };
  let offset = 0;
  TOKEN.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = TOKEN.exec(template)) !== null) {
    appendText(template.slice(offset, match.index));
    const key = match[1].toLowerCase();
    if (!TOKEN_KEYS.has(key)) {
      appendText(match[0]);
    } else if (key === "countdown") {
      const node = textDocument.createElement("span");
      node.className = "salah-hijri-countdown";
      fragment.append(node);
      nodes.push(node);
      tokens.push({ key, node, last: "" });
    } else {
      const node = textDocument.createTextNode("");
      fragment.append(node);
      nodes.push(node);
      tokens.push({ key, node, last: "" });
    }
    offset = match.index + match[0].length;
  }
  appendText(template.slice(offset));
  container.replaceChildren(fragment);
  return { template, use24Hour, nodes, tokens };
}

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
    time: formatClockText(next.time, use24Hour),
    countdown: countdown(next.delta),
    hijri: schedule.hijriNumeric,
    "hijri:dd/mm/yyyy": schedule.hijriNumeric,
    "hijri:month": schedule.hijriMonth,
    "hijri:long": schedule.hijriDate,
    location: schedule.locationName,
  };

  let state = states.get(container);
  const children = container.childNodes;
  const matchesDom = state !== undefined
    && state.template === template
    && state.use24Hour === use24Hour
    && children.length === state.nodes.length
    && state.nodes.every((node, index) => children[index] === node);
  if (!state || !matchesDom) {
    state = buildState(container, template, use24Hour);
    states.set(container, state);
  }

  for (const binding of state.tokens) {
    const value = values[binding.key];
    if (binding.key === "countdown") {
      (binding.node as HTMLElement).style.setProperty("--salah-countdown-color", countdownColor);
    }
    if (binding.last !== value) {
      binding.node.textContent = value;
      binding.last = value;
    }
  }
}

/** Drop cached status nodes after the status bar is cleared externally. */
export function resetStatusTemplate(container: HTMLElement): void {
  states.delete(container);
}
