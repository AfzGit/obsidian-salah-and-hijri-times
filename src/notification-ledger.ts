/**
 * Deduplicates notification keys across ticks and reloads.
 *
 * History is persisted with settings. Reusing the ledger after restoring a
 * cached schedule therefore cannot re-emit a notice that already fired, which
 * is why cached startup does not need to clear or reset the ledger.
 */
export class NotificationLedger {
  private readonly seen: Set<string>;
  private readonly messages: string[] = [];

  constructor(initialKeys: Iterable<string> = []) {
    this.seen = new Set(initialKeys);
  }

  /** Messages added since the ledger was created, in discovery order. */
  get notifications(): readonly string[] {
    return this.messages;
  }

  /** Record a key and message once. Returns false when the key was already seen. */
  remember(key: string, message: string): boolean {
    if (this.seen.has(key)) return false;
    this.seen.add(key);
    this.messages.push(message);
    return true;
  }

  /** Persisted keys, capped to the same recent-history window as before. */
  keys(limit = 200): string[] {
    return Array.from(this.seen).slice(-limit);
  }
}
