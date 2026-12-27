const MAX_KEYS = 200;

export class NotificationLedger {
  private readonly seen: Set<string>;
  private readonly order: string[] = [];
  private readonly messages: string[] = [];

  constructor(initialKeys: Iterable<string> = []) {
    this.seen = new Set();
    for (const key of initialKeys) {
      if (this.seen.has(key)) continue;
      this.seen.add(key);
      this.order.push(key);
      if (this.order.length > MAX_KEYS) {
        const oldest = this.order.shift();
        if (oldest !== undefined) this.seen.delete(oldest);
      }
    }
  }

  get notifications(): readonly string[] {
    return [...this.messages];
  }

  remember(key: string, message: string): boolean {
    if (this.seen.has(key)) return false;
    this.seen.add(key);
    this.order.push(key);
    if (this.order.length > MAX_KEYS) {
      const oldest = this.order.shift();
      if (oldest !== undefined) this.seen.delete(oldest);
    }
    this.messages.push(message);
    if (this.messages.length > MAX_KEYS) this.messages.shift();
    return true;
  }

  keys(limit = MAX_KEYS): string[] {
    if (!(limit > 0)) return [];
    return this.order.slice(-limit);
  }
}
