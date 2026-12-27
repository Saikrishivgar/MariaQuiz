import crypto from "node:crypto";

if (typeof window !== "undefined") {
  throw new Error(
    "Security Violation: lib/backend/synchronization.ts must only be executed on the server."
  );
}

export interface KeyedMutexStats {
  readonly activeLocks: number;
  readonly totalAcquired: number;
  readonly totalWaited: number;
  readonly totalTimeouts: number;
}

export interface SingleflightStats {
  readonly inFlightKeys: number;
  readonly executedCount: number;
  readonly coalescedCount: number;
}

export interface VersionedCacheStats {
  readonly size: number;
  readonly maxEntries: number;
  readonly hits: number;
  readonly misses: number;
  readonly evictions: number;
  readonly currentVersion: number;
}

export class MutexTimeoutError extends Error {
  readonly code = "LOCK_TIMEOUT";

  constructor(key: string, timeoutMs: number) {
    super(
      `Timed out after ${timeoutMs}ms waiting for synchronization lock (${key}).`
    );
    this.name = "MutexTimeoutError";
  }
}

interface LockWaiter {
  readonly releaseNext: () => void;
}

/**
 * Async per-key FIFO mutex.
 * Guarantees that concurrent operations touching the same logical resource
 * (e.g., same session transition, same participant answer, same join nickname)
 * execute strictly in FIFO order while unrelated keys run in full parallel.
 */
export class KeyedMutex {
  private readonly queues = new Map<string, LockWaiter[]>();
  private readonly lockedKeys = new Set<string>();
  private totalAcquired = 0;
  private totalWaited = 0;
  private totalTimeouts = 0;

  private acquire(key: string, timeoutMs?: number): Promise<() => void> {
    if (!this.lockedKeys.has(key)) {
      this.lockedKeys.add(key);
      this.totalAcquired += 1;
      return Promise.resolve(this.createReleaseFn(key));
    }

    this.totalWaited += 1;

    return new Promise<() => void>((resolve, reject) => {
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | undefined;

      const waiter: LockWaiter = {
        releaseNext: () => {
          if (settled) return;
          settled = true;
          if (timer) clearTimeout(timer);
          this.totalAcquired += 1;
          resolve(this.createReleaseFn(key));
        },
      };

      const queue = this.queues.get(key) ?? [];
      queue.push(waiter);
      this.queues.set(key, queue);

      if (timeoutMs !== undefined && timeoutMs > 0) {
        timer = setTimeout(() => {
          if (settled) return;
          settled = true;
          this.totalTimeouts += 1;
          const currentQueue = this.queues.get(key);
          if (currentQueue) {
            const idx = currentQueue.indexOf(waiter);
            if (idx !== -1) {
              currentQueue.splice(idx, 1);
            }
            if (currentQueue.length === 0) {
              this.queues.delete(key);
            }
          }
          reject(new MutexTimeoutError(key, timeoutMs));
        }, timeoutMs);
        if (typeof timer.unref === "function") {
          timer.unref();
        }
      }
    });
  }

  private createReleaseFn(key: string): () => void {
    let released = false;
    return () => {
      if (released) return;
      released = true;

      const queue = this.queues.get(key);
      if (queue && queue.length > 0) {
        const nextWaiter = queue.shift()!;
        if (queue.length === 0) {
          this.queues.delete(key);
        }
        nextWaiter.releaseNext();
        return;
      }

      this.lockedKeys.delete(key);
    };
  }

  async runExclusive<T>(
    key: string,
    fn: () => Promise<T>,
    timeoutMs = 10_000
  ): Promise<T> {
    const release = await this.acquire(key, timeoutMs);
    try {
      return await fn();
    } finally {
      release();
    }
  }

  stats(): KeyedMutexStats {
    return {
      activeLocks: this.lockedKeys.size,
      totalAcquired: this.totalAcquired,
      totalWaited: this.totalWaited,
      totalTimeouts: this.totalTimeouts,
    };
  }
}

/**
 * Singleflight request coalescer.
 * Deduplicates simultaneous identical in-flight async calls so N concurrent
 * callers share 1 underlying database read instead of triggering a thundering herd.
 */
export class SingleflightCoalescer {
  private readonly inFlight = new Map<string, Promise<unknown>>();
  private executedCount = 0;
  private coalescedCount = 0;

  do<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const existing = this.inFlight.get(key);
    if (existing) {
      this.coalescedCount += 1;
      return existing as Promise<T>;
    }

    this.executedCount += 1;
    const promise = Promise.resolve()
      .then(() => fn())
      .finally(() => {
        if (this.inFlight.get(key) === promise) {
          this.inFlight.delete(key);
        }
      });

    this.inFlight.set(key, promise);
    return promise;
  }

  stats(): SingleflightStats {
    return {
      inFlightKeys: this.inFlight.size,
      executedCount: this.executedCount,
      coalescedCount: this.coalescedCount,
    };
  }
}

export interface VersionedCacheEntry<T> {
  readonly value: T;
  readonly etag: string;
  readonly version: number;
  readonly expiresAt: number;
}

/**
 * Bounded LRU-evicting short-TTL in-memory cache with monotonic version numbers
 * and deterministic ETag tokens.
 */
export class VersionedTtlCache<T> {
  private readonly store = new Map<string, VersionedCacheEntry<T>>();
  private readonly maxEntries: number;
  private versionCounter = 0;
  private hits = 0;
  private misses = 0;
  private evictions = 0;

  constructor(maxEntries = 500) {
    this.maxEntries = Math.max(1, maxEntries);
  }

  get(key: string): VersionedCacheEntry<T> | null {
    const entry = this.store.get(key);
    if (!entry) {
      this.misses += 1;
      return null;
    }

    if (Date.now() > entry.expiresAt) {
      this.store.delete(key);
      this.misses += 1;
      return null;
    }

    // Refresh insertion order for LRU eviction
    this.store.delete(key);
    this.store.set(key, entry);
    this.hits += 1;
    return entry;
  }

  set(
    key: string,
    value: T,
    ttlMs: number,
    explicitEtag?: string
  ): VersionedCacheEntry<T> {
    if (this.store.has(key)) {
      this.store.delete(key);
    } else if (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) {
        this.store.delete(oldestKey);
        this.evictions += 1;
      }
    }

    this.versionCounter += 1;
    const version = this.versionCounter;
    const etag =
      explicitEtag ??
      `"${crypto.createHash("sha1").update(`${key}:${version}:${Date.now()}`).digest("hex").slice(0, 16)}"`;

    const entry: VersionedCacheEntry<T> = {
      value,
      etag,
      version,
      expiresAt: Date.now() + Math.max(1, ttlMs),
    };

    this.store.set(key, entry);
    return entry;
  }

  invalidate(key: string): boolean {
    return this.store.delete(key);
  }

  invalidatePrefix(prefix: string): number {
    let removed = 0;
    for (const key of Array.from(this.store.keys())) {
      if (key.startsWith(prefix)) {
        this.store.delete(key);
        removed += 1;
      }
    }
    return removed;
  }

  clear(): void {
    this.store.clear();
  }

  stats(): VersionedCacheStats {
    return {
      size: this.store.size,
      maxEntries: this.maxEntries,
      hits: this.hits,
      misses: this.misses,
      evictions: this.evictions,
      currentVersion: this.versionCounter,
    };
  }
}

export interface ConcurrencyRetryOptions {
  readonly maxAttempts?: number;
  readonly baseDelayMs?: number;
  readonly maxDelayMs?: number;
  readonly shouldRetry?: (error: unknown) => boolean;
}

const TRANSIENT_PG_CODES = new Set(["40001", "40P01", "53300", "57P03"]);

const TRANSIENT_MESSAGE_KEYWORDS = [
  "could not serialize",
  "deadlock detected",
  "too many connections",
  "fetch failed",
  "econnreset",
  "etimedout",
  "socket hang up",
  "502",
  "503",
  "504",
  "bad gateway",
  "service unavailable",
  "gateway timeout",
  "network",
] as const;

export function isTransientConcurrencyError(error: unknown): boolean {
  if (!error) return false;

  if (typeof error === "object") {
    const record = error as {
      code?: unknown;
      status?: unknown;
      statusCode?: unknown;
      message?: unknown;
      name?: unknown;
    };

    const code = typeof record.code === "string" ? record.code.toUpperCase() : "";
    if (TRANSIENT_PG_CODES.has(code)) {
      return true;
    }

    const status =
      typeof record.status === "number"
        ? record.status
        : typeof record.statusCode === "number"
          ? record.statusCode
          : 0;
    if (status === 429 || status === 502 || status === 503 || status === 504) {
      return true;
    }

    if (typeof record.message === "string") {
      const lower = record.message.toLowerCase();
      if (TRANSIENT_MESSAGE_KEYWORDS.some((kw) => lower.includes(kw))) {
        return true;
      }
    }

    if (
      typeof record.name === "string" &&
      record.name.toLowerCase().includes("retryable")
    ) {
      return true;
    }
  }

  if (typeof error === "string") {
    const lower = error.toLowerCase();
    return TRANSIENT_MESSAGE_KEYWORDS.some((kw) => lower.includes(kw));
  }

  return false;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    if (typeof timer.unref === "function") {
      timer.unref();
    }
  });
}

/**
 * Retries transient PostgreSQL serialization/deadlock (`40001`, `40P01`) and
 * transient network / 502 / 503 / 504 errors with jittered exponential backoff.
 */
export async function withConcurrencyRetry<T>(
  fn: () => Promise<T>,
  options: ConcurrencyRetryOptions = {}
): Promise<T> {
  const maxAttempts = Math.max(1, options.maxAttempts ?? 3);
  const baseDelayMs = Math.max(1, options.baseDelayMs ?? 40);
  const maxDelayMs = Math.max(baseDelayMs, options.maxDelayMs ?? 600);
  const shouldRetry = options.shouldRetry ?? isTransientConcurrencyError;

  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      if (attempt >= maxAttempts || !shouldRetry(err)) {
        throw err;
      }
      const exponential = Math.min(
        maxDelayMs,
        baseDelayMs * Math.pow(2, attempt - 1)
      );
      const jitter = Math.floor(Math.random() * Math.max(10, exponential * 0.4));
      await sleep(exponential + jitter);
    }
  }

  throw lastError;
}

// ----------------------------------------------------------------------------
// SHARED GLOBAL SINGLETONS (Reused across warm Vercel serverless invocations)
// ----------------------------------------------------------------------------
const globalForSync = globalThis as typeof globalThis & {
  __mariaquizSessionMutex?: KeyedMutex;
  __mariaquizSnapshotSingleflight?: SingleflightCoalescer;
  __mariaquizSnapshotCache?: VersionedTtlCache<unknown>;
};

export const sessionMutex: KeyedMutex =
  globalForSync.__mariaquizSessionMutex ??
  (globalForSync.__mariaquizSessionMutex = new KeyedMutex());

export const snapshotSingleflight: SingleflightCoalescer =
  globalForSync.__mariaquizSnapshotSingleflight ??
  (globalForSync.__mariaquizSnapshotSingleflight = new SingleflightCoalescer());

export const snapshotCache: VersionedTtlCache<unknown> =
  globalForSync.__mariaquizSnapshotCache ??
  (globalForSync.__mariaquizSnapshotCache = new VersionedTtlCache<unknown>(
    500
  ));
