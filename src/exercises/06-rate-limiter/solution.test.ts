import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { FakeClock } from '../../shared/deps.ts';
import { Router, ok } from '../../shared/http.ts';
import { createApp, rateLimit } from './solution.ts';

const get = (app: Router, url = '/venues', key = 'k1') =>
  app.handle({ method: 'GET', url, headers: { 'x-api-key': key } });

describe('06 · rate limiter (solution)', () => {
  it('allows a burst up to capacity, then 429 with Retry-After', async () => {
    const app = createApp({ clock: new FakeClock(), capacity: 3, refillPerSecond: 1 });
    const statuses = [];
    for (let i = 0; i < 4; i++) statuses.push((await get(app)).status);
    assert.deepEqual(statuses, [200, 200, 200, 429]);

    const limited = await get(app);
    assert.equal(limited.headers?.['retry-after'], '1');
    assert.equal((limited.body as { error: { code: string } }).error.code, 'rate_limited');
  });

  it('sets limit/remaining headers on success', async () => {
    const app = createApp({ clock: new FakeClock(), capacity: 3 });
    assert.equal((await get(app)).headers?.['x-ratelimit-remaining'], '2');
    assert.equal((await get(app)).headers?.['x-ratelimit-limit'], '3');
  });

  it('refills over time without sleeping', async () => {
    const clock = new FakeClock();
    const app = createApp({ clock, capacity: 2, refillPerSecond: 0.5 }); // 1 token / 2 s
    await get(app);
    await get(app);
    const limited = await get(app);
    assert.equal(limited.headers?.['retry-after'], '2');
    clock.advance(1_999);
    assert.equal((await get(app)).status, 429);
    clock.advance(1);
    assert.equal((await get(app)).status, 200);
  });

  it('limits clients independently and never limits /health', async () => {
    const app = createApp({ clock: new FakeClock(), capacity: 1 });
    assert.equal((await get(app, '/venues', 'a')).status, 200);
    assert.equal((await get(app, '/venues', 'a')).status, 429);
    assert.equal((await get(app, '/venues', 'b')).status, 200);
    for (let i = 0; i < 5; i++) assert.equal((await get(app, '/health', 'a')).status, 200);
  });

  it('does not run the handler when limited', async () => {
    let calls = 0;
    const app = new Router()
      .use(rateLimit({ capacity: 1, refillPerSecond: 1, clock: new FakeClock() }))
      .get('/x', () => (calls++, ok({})));
    await app.handle({ method: 'GET', url: '/x' });
    await app.handle({ method: 'GET', url: '/x' });
    assert.equal(calls, 1);
  });

  it('sweeps idle (full) buckets so memory does not grow forever', async () => {
    const clock = new FakeClock();
    const limiter = rateLimit({ capacity: 2, refillPerSecond: 1, clock, sweepEvery: 10 });
    const app = new Router().use(limiter).get('/x', () => ok({}));
    for (let i = 0; i < 9; i++) await app.handle({ method: 'GET', url: '/x', headers: { 'x-api-key': `k${i}` } });
    assert.equal(limiter.bucketCount(), 9);
    clock.advance(10_000);
    await app.handle({ method: 'GET', url: '/x', headers: { 'x-api-key': 'fresh' } });
    assert.equal(limiter.bucketCount(), 1);
  });
});
