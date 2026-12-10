import type { EventNotificationRule } from "./types";

/**
 * Per-event notification toggles.
 *
 * The modal edits a working copy so Cancel can discard everything. Every change
 * returns a new map with a copied entry, never mutating the saved rules, and
 * reads the latest value so toggling one column cannot revert the other.
 */

export type EventRuleField = "reached" | "advance";

export const EVENT_RULE_DEFAULTS: EventNotificationRule = { reached: true, advance: true };
export const CALENDAR_RULE_DEFAULTS: EventNotificationRule = { reached: true, advance: false };

/** Return a copy of `rules` with one field changed for `key`. */
export function setRuleToggle(
  rules: Record<string, EventNotificationRule>,
  key: string,
  field: EventRuleField,
  enabled: boolean,
  defaults: EventNotificationRule = EVENT_RULE_DEFAULTS,
): Record<string, EventNotificationRule> {
  const current = rules[key] ?? defaults;
  return { ...rules, [key]: { ...current, [field]: enabled } };
}
