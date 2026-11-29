import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import type { Router } from '../../shared/http.ts';
import { FakeChannel, InMemoryPreferences, createApp, type OrderEvent } from './solution.ts';

const event = (overrides: Partial<OrderEvent> = {}): OrderEvent => ({
  eventId: 'e1',
  type: 'order.accepted',
  orderId: 'o1',
  customerId: 'c1',
  venueId: 'v1',
  occurredAt: '2026-01-01T12:00:00Z',
  ...overrides,
});

describe('10 · order notifications (solution)', () => {
  let push: FakeChannel;
  let venueTablet: FakeChannel;
  let analytics: FakeChannel;
  let sleeps: number[];
  let app: Router;
  const publish = (e: unknown) => app.handle({ method: 'POST', url: '/internal/order-events', body: e });

  afterEach(() => mock.restoreAll());

  beforeEach(() => {
    mock.method(console, 'warn', () => {});
    push = new FakeChannel('push');
    venueTablet = new FakeChannel('venueTablet');
    analytics = new FakeChannel('analytics');
    sleeps = [];
    app = createApp({
      push,
      venueTablet,
      analytics,
      preferences: new InMemoryPreferences(new Set(['c-quiet'])),
      sleep: async (ms) => void sleeps.push(ms),
    });
  });

  it('routes events to interested subscribers and reports the outcome', async () => {
    const res = await publish(event());
    assert.equal(res.status, 202);
    assert.deepEqual(res.body, { eventId: 'e1', delivered: ['push', 'analytics'], skipped: [], failed: [] });

    await publish(event({ eventId: 'e2', type: 'order.cancelled' }));
    assert.equal(venueTablet.sent.length, 1);
  });

  it('processes a duplicate eventId only once', async () => {
    await publish(event());
    const dup = await publish(event());
    assert.equal(dup.status, 200);
    assert.deepEqual(dup.body, { eventId: 'e1', duplicate: true });
    assert.equal(push.sent.length, 1);
  });

  it('skips push for opted-out customers (not a failure)', async () => {
    const res = await publish(event({ customerId: 'c-quiet' }));
    assert.deepEqual(res.body, { eventId: 'e1', delivered: ['analytics'], skipped: ['push'], failed: [] });
  });

  it('retries a flaky subscriber with backoff', async () => {
    push.failNext(2);
    const res = await publish(event());
    assert.deepEqual((res.body as { delivered: string[] }).delivered, ['push', 'analytics']);
    assert.deepEqual(sleeps, [100, 200]);
  });

  it('isolates failures and dead-letters after max attempts', async () => {
    push.failNext(10);
    const res = await publish(event());
    assert.deepEqual(res.body, { eventId: 'e1', delivered: ['analytics'], skipped: [], failed: ['push'] });
    assert.equal(analytics.sent.length, 1);

    const dl = await app.handle({ method: 'GET', url: '/internal/dead-letters' });
    const [letter] = (dl.body as { deadLetters: { subscriber: string; attempts: number; error: string }[] }).deadLetters;
    assert.equal(letter?.subscriber, 'push');
    assert.equal(letter?.attempts, 3);
    assert.equal(letter?.error, 'push unavailable');
  });

  it('validates events', async () => {
    for (const bad of [{}, event({ type: 'order.teleported' as OrderEvent['type'] }), event({ occurredAt: 'yesterday' }), event({ orderId: '' })]) {
      assert.equal((await publish(bad)).status, 400);
    }
  });
});
