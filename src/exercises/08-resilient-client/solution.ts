/**
 * ✅ Reference solution: resilient upstream client
 *
 * Key points
 * - Decorator: `ResilientVenueClient` wraps a `VenueClient`. Callers don't change, and each
 *   policy (timeout, retry, breaker, cache) is a small unit you can test alone.
 * - Order matters: cache → breaker → retry → timeout → call. The breaker wraps the *whole*
 *   retried call. Otherwise one bad request would open it three times faster.
 * - Classify errors: timeouts/5xx are retryable. 404 is a *healthy* answer (no retry, no breaker
 *   failure, no stale fallback). 4xx is our bug (no retry).
 * - Timeout aborts the underlying request via AbortSignal, so no work leaks.
 * - Backoff with "equal jitter": delay * (0.5 + random/2). This de-synchronizes clients (no
 *   thundering herd), and injecting `random` keeps tests deterministic.
 * - Half-open allows exactly one trial. Concurrent calls fail fast until it resolves.
 * - Stale-while-error: a 9-minute-old price config is better than checkout being down. That's a
 *   *product* decision, so say it and confirm it with the interviewer.
 */
import { realSleep, systemClock, type Clock, type Sleep } from '../../shared/deps.ts';
import {
  ScriptedVenueClient,
  TimeoutError,
  UpstreamError,
  UpstreamUnavailableError,
  VenueNotFoundError,
  type ResilienceOptions,
  type Venue,
  type VenueClient,
} from './starter.ts';

export { ScriptedVenueClient, UpstreamUnavailableError, VenueNotFoundError, type Venue };

// ---------------------------------------------------------------------------
// Timeout
// ---------------------------------------------------------------------------

export async function withTimeout<T>(task: (signal: AbortSignal) => Promise<T>, ms: number): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new TimeoutError(ms)), ms);
  try {
    return await task(controller.signal);
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------------------
// Retry
// ---------------------------------------------------------------------------

export const isRetryable = (err: unknown) =>
  err instanceof TimeoutError || (err instanceof UpstreamError && err.retryable);

export async function retry<T>(
  task: () => Promise<T>,
  opts: { maxAttempts: number; baseDelayMs: number; sleep: Sleep; random: () => number },
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await task();
    } catch (err) {
      if (attempt >= opts.maxAttempts || !isRetryable(err)) throw err;
      const delay = opts.baseDelayMs * 2 ** (attempt - 1);
      await opts.sleep(Math.round(delay * (0.5 + opts.random() / 2)));
    }
  }
}

// ---------------------------------------------------------------------------
// Circuit breaker
// ---------------------------------------------------------------------------

export type BreakerState = 'closed' | 'open' | 'half_open';

export class CircuitOpenError extends Error {
  constructor() {
    super('Circuit is open');
  }
}

export class CircuitBreaker {
  private state: BreakerState = 'closed';
  private failures = 0;
  private openedAt = 0;
  private trialInFlight = false;

  constructor(
    private readonly failureThreshold: number,
    private readonly cooldownMs: number,
    private readonly clock: Clock,
    /** Which errors mean "upstream is unhealthy" */
    private readonly isFailure: (err: unknown) => boolean = () => true,
  ) {}

  get currentState(): BreakerState {
    return this.state;
  }

  async execute<T>(task: () => Promise<T>): Promise<T> {
    if (this.state === 'open') {
      if (this.clock.now().getTime() - this.openedAt < this.cooldownMs) throw new CircuitOpenError();
      this.state = 'half_open';
    }
    if (this.state === 'half_open') {
      if (this.trialInFlight) throw new CircuitOpenError();
      this.trialInFlight = true;
    }

    try {
      const result = await task();
      this.onSuccess();
      return result;
    } catch (err) {
      if (this.isFailure(err)) this.onFailure();
      else this.onSuccess();
      throw err;
    } finally {
      this.trialInFlight = false;
    }
  }

  private onSuccess(): void {
    this.failures = 0;
    this.state = 'closed';
  }

  private onFailure(): void {
    this.failures++;
    if (this.state === 'half_open' || this.failures >= this.failureThreshold) {
      this.state = 'open';
      this.openedAt = this.clock.now().getTime();
    }
  }
}

// ---------------------------------------------------------------------------
// The decorator
// ---------------------------------------------------------------------------

interface CacheEntry {
  venue: Venue;
  storedAt: number;
}

export class ResilientVenueClient {
  private readonly cache = new Map<string, CacheEntry>();
  private readonly breaker: CircuitBreaker;
  private readonly o: Required<ResilienceOptions>;

  constructor(
    private readonly inner: VenueClient,
    options: ResilienceOptions = {},
  ) {
    this.o = {
      timeoutMs: 300,
      maxAttempts: 3,
      baseDelayMs: 50,
      failureThreshold: 5,
      cooldownMs: 30_000,
      freshMs: 60_000,
      maxStaleMs: 10 * 60_000,
      clock: systemClock,
      sleep: realSleep,
      random: Math.random,
      ...options,
    };
    this.breaker = new CircuitBreaker(
      this.o.failureThreshold,
      this.o.cooldownMs,
      this.o.clock,
      (err) => !(err instanceof VenueNotFoundError),
    );
  }

  get breakerState(): BreakerState {
    return this.breaker.currentState;
  }

  async getVenue(slug: string): Promise<{ venue: Venue; stale: boolean }> {
    const now = this.o.clock.now().getTime();
    const cached = this.cache.get(slug);
    if (cached && now - cached.storedAt < this.o.freshMs) return { venue: cached.venue, stale: false };

    try {
      const venue = await this.breaker.execute(() =>
        retry(() => withTimeout((signal) => this.inner.getVenue(slug, signal), this.o.timeoutMs), this.o),
      );
      this.cache.set(slug, { venue, storedAt: this.o.clock.now().getTime() });
      return { venue, stale: false };
    } catch (err) {
      if (err instanceof VenueNotFoundError) throw err;
      if (cached && now - cached.storedAt <= this.o.maxStaleMs) {
        console.warn('[venue-client] serving stale venue', { slug, ageMs: now - cached.storedAt });
        return { venue: cached.venue, stale: true };
      }
      throw new UpstreamUnavailableError(`Venue service unavailable for '${slug}'`, err);
    }
  }
}
