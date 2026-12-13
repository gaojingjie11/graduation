export type RefreshMode = boolean | "poll";

interface CachedRead<T> {
  promise: Promise<T>;
  startedAt: number;
  pending: boolean;
}

export class SharedRead<T> {
  private cached?: CachedRead<T>;

  get(load: () => Promise<T>, mode: RefreshMode): Promise<T> {
    const cached = this.cached;
    const fresh = cached && Date.now() - cached.startedAt < 30_000;
    if (cached && (cached.pending || mode === false || (mode === "poll" && fresh))) return cached.promise;

    const entry: CachedRead<T> = {
      startedAt: Date.now(),
      pending: true,
      promise: load().then((value) => this.cached === entry ? value : this.get(load, false))
        .catch((error) => {
          if (this.cached === entry) this.clear();
          throw error;
        }).finally(() => { entry.pending = false; }),
    };
    this.cached = entry;
    return entry.promise;
  }

  clear() {
    this.cached = undefined;
  }
}

export interface PendingRead<T> {
  controller: AbortController;
  promise: Promise<T>;
  subscribers: number;
}

// Each caller cancels its own wait. The shared fetch stops when its last caller leaves.
export function subscribeToRead<T>(entry: PendingRead<T>, signal: AbortSignal) {
  entry.subscribers++;
  let abort: () => void;
  return new Promise<T>((resolve, reject) => {
    abort = () => {
      if (entry.subscribers === 1) entry.controller.abort();
      reject(signal.reason);
    };
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
    entry.promise.then(resolve, reject);
  }).finally(() => {
    signal.removeEventListener("abort", abort);
    if (--entry.subscribers === 0 && signal.aborted) entry.controller.abort();
  });
}
