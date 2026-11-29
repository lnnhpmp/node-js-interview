import { describe, it } from 'node:test';
// import assert from 'node:assert/strict';
// import { FakeClock } from '../../shared/deps.ts';
// import { createApp, rateLimit } from './starter.ts';

describe('06 · rate limiter', () => {
  it.todo('burst up to capacity, then 429 with rate_limited + retry-after');
  it.todo('success responses carry x-ratelimit-limit / x-ratelimit-remaining');
  it.todo('tokens refill with time (FakeClock.advance, no sleeping)');
  it.todo('different API keys have separate buckets');
  it.todo('/health is never limited');
  it.todo('the handler does not run when limited');
  it.todo('idle buckets are evicted');
});
