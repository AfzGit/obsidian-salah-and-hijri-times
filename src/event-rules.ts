import type { EventNotificationRule } from "./types";

export type EventRuleField = "reached" | "advance";

export const EVENT_RULE_DEFAULTS: EventNotificationRule = { reached: true, advance: true };
export const CALENDAR_RULE_DEFAULTS: EventNotificationRule = { reached: true, advance: false };

export function setRuleToggle(
  rules: Record<string, EventNotificationRule>,
  key: string,
  field: EventRuleField,
  enabled: boolean,
  defaults: EventNotificationRule = EVENT_RULE_DEFAULTS,
): Record<string, EventNotificationRule> {
  const existing = rules[key];
  const current: EventNotificationRule = {
    reached: existing?.reached ?? defaults.reached,
    advance: existing?.advance ?? defaults.advance,
  };
  return { ...rules, [key]: { ...current, [field]: enabled } };
}
