export class NotificationLedger {
  private readonly seen: Set<string>;
  private readonly messages: string[] = [];

  constructor(initialKeys: Iterable<string> = []) {
    this.seen = new Set(initialKeys);
  }

  get notifications(): readonly string[] {
    return [...this.messages];
  }

  remember(key: string, message: string): boolean {
    if (this.seen.has(key)) return false;
    this.seen.add(key);
    this.messages.push(message);
    return true;
  }

  keys(limit = 200): string[] {
    if (!(limit > 0)) return [];
    return Array.from(this.seen).slice(-limit);
  }
}
