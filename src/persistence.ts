/**
 * Coalesced, serialized settings persistence.
 *
 * Text fields and sliders can emit many changes in quick succession. Writing
 * on every event is wasteful and can let an older asynchronous write finish
 * after a newer one. This writer debounces scheduled saves, always reads the
 * latest state at write time, skips unchanged state, and serializes writes so
 * they cannot complete out of order.
 */

export interface WriterTimers {
  setTimeout(callback: () => void, delay: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface CoalescedWriterOptions<T> {
  /** Persist one immutable snapshot. */
  save: (value: T) => Promise<void>;
  /** Read the current live state at write time. */
  read: () => T;
  /** Debounce interval in milliseconds. */
  delay?: number;
  /** Timer implementation; the plugin supplies window timers and tests supply fakes. */
  timers: WriterTimers;
  /** Injectable serializer; defaults to JSON. */
  serialize?: (value: T) => string;
  /** Report background failures without creating unhandled rejections. */
  onError?: (error: unknown) => void;
}

export class CoalescedWriter<T> {
  private readonly delay: number;
  private readonly timers: WriterTimers;
  private readonly serialize: (value: T) => string;
  private timer: unknown = null;
  private chain: Promise<void> = Promise.resolve();
  private lastSavedSignature: string | null = null;
  private disposed = false;

  constructor(private readonly options: CoalescedWriterOptions<T>) {
    this.delay = options.delay ?? 400;
    this.timers = options.timers;
    this.serialize = options.serialize ?? ((value: T) => JSON.stringify(value));
  }

  /** Whether a debounced save is currently waiting. */
  get hasPendingTimer(): boolean {
    return this.timer !== null;
  }

  /** Debounce a save. Repeated calls keep only the latest state. */
  schedule(): void {
    if (this.disposed) return;
    if (this.timer !== null) this.timers.clearTimeout(this.timer);
    this.timer = this.timers.setTimeout(() => {
      this.timer = null;
      void this.flush().catch(error => this.options.onError?.(error));
    }, this.delay);
  }

  /** Cancel the debounce and persist the newest state, serialized after earlier writes. */
  flush(): Promise<void> {
    if (this.timer !== null) {
      this.timers.clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.disposed) return this.chain;

    const run = async (): Promise<void> => {
      const value = this.options.read();
      const signature = this.serialize(value);
      if (signature === this.lastSavedSignature) return;
      // Snapshot by value so settings mutations during an in-flight write cannot
      // make the payload disagree with the signature that was just checked.
      const snapshot = JSON.parse(signature) as T;
      await this.options.save(snapshot);
      this.lastSavedSignature = signature;
    };

    // `chain` is always settling because every queued run is caught below.
    const next = this.chain.then(run);
    this.chain = next.catch(() => undefined);
    return next;
  }

  /** Flush pending work and stop accepting new schedule() calls. */
  async dispose(): Promise<void> {
    const flushed = this.flush();
    this.disposed = true;
    await flushed;
  }
}
