/**
 * ✅ Reference solution: token bucket rate limiter
 *
 * Key points
 * - Lazy refill: no timers. On each request, add `elapsed * rate` tokens (capped at capacity).
 *   That's O(1) and deterministic with an injected clock.
 * - `TokenBucket` is a tiny class with one job, and the middleware composes it with key
 *   extraction and HTTP concerns (headers, 429). Each piece can be tested on its own.
 * - Retry-After = ceil(missing tokens / rate). Rounding *up* so a client that obeys it succeeds.
 * - Memory: a bucket that has refilled to full is indistinguishable from a new one, so the
 *   sweep drops those.
 * - Multi-instance: the same algorithm in Redis (Lua script for atomic read-modify-write). Decide
 *   fail-open vs fail-closed when Redis is unavailable (usually fail-open for read endpoints).
 */
import { HttpError, Router, ok, type ApiRequest, type Middleware } from '../../shared/http.ts';
import { systemClock, type Clock } from '../../shared/deps.ts';

export class TokenBucket {
  private tokens: number;
  private updatedAt: number;

  constructor(
    private readonly capacity: number,
    private readonly refillPerMs: number,
    now: number,
  ) {
    this.tokens = capacity;
    this.updatedAt = now;
  }

  /** Returns remaining tokens, or the ms until one is available. */
  take(now: number): { allowed: true; remaining: number } | { allowed: false; retryAfterMs: number } {
    this.refill(now);
    if (this.tokens >= 1) {
      this.tokens -= 1;
      return { allowed: true, remaining: Math.floor(this.tokens) };
    }
    return { allowed: false, retryAfterMs: (1 - this.tokens) / this.refillPerMs };
  }

  isFull(now: number): boolean {
    this.refill(now);
    return this.tokens >= this.capacity;
  }

  private refill(now: number): void {
    const elapsed = Math.max(0, now - this.updatedAt);
    this.tokens = Math.min(this.capacity, this.tokens + elapsed * this.refillPerMs);
    this.updatedAt = now;
  }
}

export interface RateLimitOptions {
  capacity: number;
  refillPerSecond: number;
  clock?: Clock;
  keyOf?: (req: ApiRequest) => string;
  skip?: (req: ApiRequest) => boolean;
  /** Sweep idle buckets every N requests (default 1000) */
  sweepEvery?: number;
}

export const defaultKeyOf = (req: ApiRequest): string =>
  req.headers['x-api-key'] ?? req.headers['x-forwarded-for']?.split(',')[0]?.trim() ?? 'anonymous';

export function rateLimit(options: RateLimitOptions): Middleware & { bucketCount(): number } {
  if (options.capacity < 1 || options.refillPerSecond <= 0) throw new Error('Invalid rate limit options');
  const { capacity, refillPerSecond, clock = systemClock, keyOf = defaultKeyOf, skip, sweepEvery = 1000 } = options;
  const buckets = new Map<string, TokenBucket>();
  let requests = 0;

  const middleware: Middleware = async (req, next) => {
    if (skip?.(req)) return next();

    const now = clock.now().getTime();
    if (++requests % sweepEvery === 0) {
      for (const [key, bucket] of buckets) if (bucket.isFull(now)) buckets.delete(key);
    }

    const key = keyOf(req);
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = new TokenBucket(capacity, refillPerSecond / 1000, now);
      buckets.set(key, bucket);
    }

    const result = bucket.take(now);
    if (!result.allowed) {
      const retryAfter = Math.ceil(result.retryAfterMs / 1000);
      const error = new HttpError(429, 'rate_limited', 'Too many requests', { retryAfterSeconds: retryAfter });
      // Errors carry no headers in our tiny framework, so build the response here.
      return {
        status: error.status,
        body: { error: { code: error.code, message: error.message, details: error.details } },
        headers: { 'retry-after': String(retryAfter), 'x-ratelimit-limit': String(capacity), 'x-ratelimit-remaining': '0' },
      };
    }

    const response = await next();
    return {
      ...response,
      headers: {
        ...response.headers,
        'x-ratelimit-limit': String(capacity),
        'x-ratelimit-remaining': String(result.remaining),
      },
    };
  };

  return Object.assign(middleware, { bucketCount: () => buckets.size });
}

export interface Deps {
  clock?: Clock;
  capacity?: number;
  refillPerSecond?: number;
}

export function createApp(deps: Deps = {}): Router {
  const { clock = systemClock, capacity = 5, refillPerSecond = 1 } = deps;
  return new Router()
    .use(rateLimit({ capacity, refillPerSecond, clock, skip: (req) => req.path === '/health' }))
    .get('/health', () => ok({ status: 'ok' }))
    .get('/venues', () => ok({ venues: [{ slug: 'pizza-place' }, { slug: 'sushi-bar' }] }));
}
