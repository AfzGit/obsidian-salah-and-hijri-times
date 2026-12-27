export interface WriterTimers {
  setTimeout(callback: () => void, delay: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface CoalescedWriterOptions<T> {

  save: (value: T) => Promise<void>;

  read: () => T;

  delay?: number;

  timers: WriterTimers;

  serialize?: (value: T) => string;

  clone?: (value: T) => T;

  onError?: (error: unknown) => void;
}

export class CoalescedWriter<T> {
  private readonly delay: number;
  private readonly timers: WriterTimers;
  private readonly serialize: (value: T) => string;
  private readonly clone: (value: T) => T;
  private timer: unknown = null;
  private chain: Promise<void> = Promise.resolve();
  private lastSavedSignature: string | null = null;
  private disposed = false;

  constructor(private readonly options: CoalescedWriterOptions<T>) {
    this.delay = options.delay ?? 400;
    this.timers = options.timers;
    this.serialize = options.serialize ?? ((value: T) => JSON.stringify(value));
    this.clone = options.clone ?? ((value: T) => {
      try {
        return JSON.parse(JSON.stringify(value)) as T;
      } catch {
        return value;
      }
    });
  }

  get hasPendingTimer(): boolean {
    return this.timer !== null;
  }

  schedule(): void {
    if (this.disposed) return;
    if (this.timer !== null) this.timers.clearTimeout(this.timer);
    this.timer = this.timers.setTimeout(() => {
      this.timer = null;
      void this.flush().catch(error => {
        try {
          this.options.onError?.(error);
        } catch (handlerError) {
          console.error("CoalescedWriter error handler failed.", handlerError);
        }
      });
    }, this.delay);
  }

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

      const snapshot = this.clone(value);
      await this.options.save(snapshot);
      this.lastSavedSignature = signature;
    };

    const next = this.chain.then(run);
    this.chain = next.catch(() => undefined);
    return next;
  }

  async dispose(): Promise<void> {
    const flushed = this.flush();
    this.disposed = true;
    await flushed;
  }
}
