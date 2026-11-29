/**
 * 🚧 INCOMPLETE. Implement ResilientVenueClient (see PROMPT.md).
 *
 * Given: the VenueClient interface, error types, and a scriptable fake upstream for tests.
 */
import { realSleep, systemClock, type Clock, type Sleep } from '../../shared/deps.ts';

export interface Venue {
  slug: string;
  name: string;
  basePrice: number;
}

export interface VenueClient {
  getVenue(slug: string, signal?: AbortSignal): Promise<Venue>;
}

/** Upstream answered with an error status. */
export class UpstreamError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
  ) {
    super(message);
  }
}

/** A healthy answer that happens to be "no such venue". Not retryable, not a breaker failure. */
export class VenueNotFoundError extends Error {
  constructor(readonly slug: string) {
    super(`Venue ${slug} not found`);
  }
}

export class TimeoutError extends Error {
  constructor(ms: number) {
    super(`Timed out after ${ms} ms`);
  }
}

/** Thrown by the resilient client when it can't produce an answer. Map to 503. */
export class UpstreamUnavailableError extends Error {
  constructor(
    message: string,
    override readonly cause?: unknown,
  ) {
    super(message);
  }
}

export type Behaviour = 'ok' | 'error' | 'fatal' | 'not_found' | 'hang';

/**
 * Fake upstream. Script it with `next('error', 'error', 'ok')`; after the script runs out it
 * uses `fallback`. 'hang' never resolves unless the signal aborts.
 */
export class ScriptedVenueClient implements VenueClient {
  calls = 0;
  private script: Behaviour[] = [];

  constructor(public fallback: Behaviour = 'ok') {}

  next(...behaviours: Behaviour[]): this {
    this.script.push(...behaviours);
    return this;
  }

  async getVenue(slug: string, signal?: AbortSignal): Promise<Venue> {
    this.calls++;
    const behaviour = this.script.shift() ?? this.fallback;
    switch (behaviour) {
      case 'ok':
        return { slug, name: `Venue ${slug}`, basePrice: 190 };
      case 'error':
        throw new UpstreamError('503 Service Unavailable', true);
      case 'fatal':
        throw new UpstreamError('400 Bad Request', false);
      case 'not_found':
        throw new VenueNotFoundError(slug);
      case 'hang':
        return new Promise((_, reject) => {
          signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
        });
    }
  }
}

export interface ResilienceOptions {
  timeoutMs?: number;
  maxAttempts?: number;
  baseDelayMs?: number;
  failureThreshold?: number;
  cooldownMs?: number;
  freshMs?: number;
  maxStaleMs?: number;
  clock?: Clock;
  sleep?: Sleep;
  random?: () => number;
}

export class ResilientVenueClient {
  constructor(
    private readonly inner: VenueClient,
    private readonly options: ResilienceOptions = {},
  ) {
    void this.inner;
    void this.options;
    void systemClock;
    void realSleep;
  }

  async getVenue(slug: string): Promise<{ venue: Venue; stale: boolean }> {
    void slug;
    throw new Error('Not implemented');
  }
}
