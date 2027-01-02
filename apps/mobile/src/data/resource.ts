export type ResourceState<T> =
  | { status: 'idle' | 'loading'; data?: T; error?: undefined }
  | { status: 'success'; data: T; error?: undefined }
  | { status: 'error'; data?: T; error: Error };

/** Tiny cached async resource with subscribe/getSnapshot for useSyncExternalStore. */
export class Resource<T> {
  private state: ResourceState<T> = { status: 'idle' };
  private listeners = new Set<() => void>();
  private inflight?: Promise<void>;
  /** A forced reload was asked while a load was running (it may have read stale inputs). */
  private again = false;

  constructor(private readonly loader: () => Promise<T>) {}

  getSnapshot = (): ResourceState<T> => this.state;

  subscribe = (l: () => void): (() => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };

  private set(next: ResourceState<T>) {
    this.state = next;
    this.listeners.forEach((l) => l());
  }

  /**
   * Resolves once no load is running or queued: a forced reload queued behind a running (possibly
   * failed) read is waited for, so callers never judge a snapshot while a read is still pending.
   */
  async settled(): Promise<void> {
    while (this.inflight) await this.inflight;
  }

  /**
   * Loads once; `force` reloads (used by "Try again" and when sources change). A forced reload during a
   * running load runs again once it finishes, so the newest change is never lost to an older read.
   */
  load(force = false): Promise<void> {
    if (this.inflight) { if (force) this.again = true; return this.inflight; }
    if (!force && this.state.status === 'success') return Promise.resolve();
    this.set({ status: 'loading', data: this.state.data });
    this.inflight = this.loader()
      .then((data) => this.set({ status: 'success', data }))
      .catch((error: unknown) => this.set({ status: 'error', data: this.state.data, error: error instanceof Error ? error : new Error(String(error)) }))
      .finally(() => {
        this.inflight = undefined;
        if (this.again) { this.again = false; void this.load(true); }
      });
    return this.inflight;
  }
}
