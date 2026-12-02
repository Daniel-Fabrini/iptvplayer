export type ResourceState<T> =
  | { status: 'idle' | 'loading'; data?: T; error?: undefined }
  | { status: 'success'; data: T; error?: undefined }
  | { status: 'error'; data?: T; error: Error };

/** Tiny cached async resource with subscribe/getSnapshot for useSyncExternalStore. */
export class Resource<T> {
  private state: ResourceState<T> = { status: 'idle' };
  private listeners = new Set<() => void>();
  private inflight?: Promise<void>;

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

  /** Loads once; `force` reloads (used by "Try again"). */
  load(force = false): Promise<void> {
    if (this.inflight) return this.inflight;
    if (!force && this.state.status === 'success') return Promise.resolve();
    this.set({ status: 'loading', data: this.state.data });
    this.inflight = this.loader()
      .then((data) => this.set({ status: 'success', data }))
      .catch((error: unknown) => this.set({ status: 'error', data: this.state.data, error: error instanceof Error ? error : new Error(String(error)) }))
      .finally(() => { this.inflight = undefined; });
    return this.inflight;
  }
}
