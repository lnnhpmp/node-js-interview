import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { FakeClock, sequentialIds } from '../../shared/deps.ts';
import type { Router } from '../../shared/http.ts';
import { InMemoryOrderRepository, createApp, type Order } from './solution.ts';

const BODY = {
  venueId: 'v1',
  customerId: 'c1',
  items: [
    { itemId: 'burger', quantity: 2, unitPriceCents: 1250 },
    { itemId: 'fries', quantity: 1, unitPriceCents: 450 },
  ],
};

describe('02 · order lifecycle (solution)', () => {
  let app: Router;
  let repo: InMemoryOrderRepository;
  let clock: FakeClock;

  const create = (key = 'k1', body: unknown = BODY) =>
    app.handle({ method: 'POST', url: '/orders', headers: { 'Idempotency-Key': key }, body });
  const transition = (id: string, body: unknown) =>
    app.handle({ method: 'POST', url: `/orders/${id}/transitions`, body });

  beforeEach(() => {
    repo = new InMemoryOrderRepository();
    clock = new FakeClock('2026-01-01T12:00:00Z');
    app = createApp({ repo, clock, ids: sequentialIds('ord') });
  });

  it('creates an order with a server-computed total', async () => {
    const res = await create();
    assert.equal(res.status, 201);
    assert.equal(res.headers?.location, '/orders/ord_1');
    const order = res.body as Order;
    assert.equal(order.totalCents, 2950);
    assert.equal(order.status, 'placed');
    assert.equal(order.version, 1);
    assert.deepEqual(order.history, [{ status: 'placed', at: '2026-01-01T12:00:00.000Z' }]);
  });

  it('validates the body and lists every problem', async () => {
    const res = await create('k1', { venueId: '', items: [{ itemId: 'x', quantity: 0, unitPriceCents: -1 }] });
    assert.equal(res.status, 400);
    const details = (res.body as { error: { details: string[] } }).error.details;
    assert.equal(details.length, 4);
  });

  it('requires an Idempotency-Key header', async () => {
    const res = await app.handle({ method: 'POST', url: '/orders', body: BODY });
    assert.equal(res.status, 400);
  });

  describe('idempotency', () => {
    it('replays the same response for the same key + body', async () => {
      const first = await create('k1');
      const second = await create('k1', { ...BODY, customerId: 'c1' }); // same content
      assert.deepEqual(second.body, first.body);
      assert.equal(second.headers?.['idempotent-replayed'], 'true');
      assert.equal(repo.count(), 1);
    });

    it('treats a different key order as the same body', async () => {
      await create('k1');
      const { items, customerId, venueId } = BODY;
      const res = await create('k1', { items, customerId, venueId });
      assert.equal(res.status, 201);
      assert.equal(repo.count(), 1);
    });

    it('rejects the same key with a different body', async () => {
      await create('k1');
      const res = await create('k1', { ...BODY, customerId: 'c2' });
      assert.equal(res.status, 422);
      assert.equal(repo.count(), 1);
    });

    it('creates exactly one order for concurrent duplicates', async () => {
      const results = await Promise.all([create('k1'), create('k1'), create('k1')]);
      assert.deepEqual(results.map((r) => r.status), [201, 201, 201]);
      assert.equal(repo.count(), 1);
    });
  });

  describe('transitions', () => {
    it('walks the happy path and records history', async () => {
      await create();
      for (const to of ['accepted', 'picked_up', 'delivered']) {
        clock.advance(60_000);
        assert.equal((await transition('ord_1', { to })).status, 200);
      }
      const order = (await app.handle({ method: 'GET', url: '/orders/ord_1' })).body as Order;
      assert.equal(order.status, 'delivered');
      assert.equal(order.version, 4);
      assert.deepEqual(order.history.map((h) => h.status), ['placed', 'accepted', 'picked_up', 'delivered']);
      assert.equal(order.updatedAt, '2026-01-01T12:03:00.000Z');
    });

    it('rejects illegal transitions with 409 invalid_transition', async () => {
      await create();
      const skip = await transition('ord_1', { to: 'delivered' });
      assert.equal(skip.status, 409);
      assert.equal((skip.body as { error: { code: string } }).error.code, 'invalid_transition');

      await transition('ord_1', { to: 'cancelled' });
      assert.equal((await transition('ord_1', { to: 'accepted' })).status, 409);
    });

    it('rejects a stale expectedVersion with 409 version_conflict', async () => {
      await create();
      await transition('ord_1', { to: 'accepted', expectedVersion: 1 });
      const stale = await transition('ord_1', { to: 'cancelled', expectedVersion: 1 });
      assert.equal(stale.status, 409);
      assert.equal((stale.body as { error: { code: string } }).error.code, 'version_conflict');
    });

    it('validates the target status and returns 404 for unknown orders', async () => {
      await create();
      assert.equal((await transition('ord_1', { to: 'teleported' })).status, 400);
      assert.equal((await transition('nope', { to: 'accepted' })).status, 404);
    });
  });
});
