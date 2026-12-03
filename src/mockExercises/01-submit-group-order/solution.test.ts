import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import type { Router } from '../../shared/http.ts';
import { FakeClock, sequentialIds } from '../../shared/deps.ts';
import {
  createApp,
  InMemoryMenuService,
  type GroupOrderView,
  type MenuItem,
  type MenuService,
} from './solution.ts';

const ITEMS: MenuItem[] = [
  { id: 'burger', name: 'Burger', priceCents: 1000 },
  { id: 'fries', name: 'Fries', priceCents: 400 },
];
const HOST = 'host';
const ANNA = 'anna';

describe('group order', () => {
  let app: Router;

  const createOrder = (
    body: unknown = { venueId: 'v1', items: [{ itemId: 'burger', quantity: 1 }] },
    key = 'k1',
    caller = HOST,
  ) =>
    app.handle({
      method: 'POST',
      url: '/orders',
      headers: { 'Idempotency-Key': key, 'X-Customer-Id': caller },
      body,
    });
  const setItems = (orderId: string, customerId: string, items: unknown, caller = customerId) =>
    app.handle({
      method: 'PUT',
      url: `/orders/${orderId}/participants/${customerId}/items`,
      headers: { 'X-Customer-Id': caller },
      body: { items },
    });
  const getOrder = async (orderId: string) =>
    (await app.handle({ method: 'GET', url: `/orders/${orderId}` })).body as GroupOrderView;
  const submit = (orderId: string, caller: string) =>
    app.handle({
      method: 'POST',
      url: `/orders/${orderId}/submit`,
      headers: { 'X-Customer-Id': caller },
    });
  const errorCode = (res: { body?: unknown }) =>
    (res.body as { error: { code: string } }).error.code;

  beforeEach(() => {
    app = createApp({
      menu: new InMemoryMenuService({ v1: ITEMS }),
      ids: sequentialIds('grp'),
      clock: new FakeClock(),
    });
  });

  describe('create', () => {
    it('creates an open order with the host as first participant', async () => {
      const res = await createOrder();
      assert.equal(res.status, 201);
      assert.equal(res.headers?.location, '/orders/grp_1');
      const view = res.body as GroupOrderView;
      assert.equal(view.status, 'open');
      assert.equal(view.hostId, HOST);
      assert.equal(view.totalCents, 1000);
      assert.match(view.shareUrl, /grp_1/);
    });

    it('replays the same response for a retried request with the same key', async () => {
      const a = await createOrder();
      const b = await createOrder();
      assert.deepEqual(b, a);
      assert.equal((await createOrder(undefined, 'k2')).status, 201); // new key → new order
      assert.equal((await getOrder('grp_2')).id, 'grp_2');
    });

    it('rejects reusing a key with a different body', async () => {
      await createOrder();
      const res = await createOrder({ venueId: 'v1', items: [{ itemId: 'fries', quantity: 1 }] });
      assert.equal(res.status, 422);
      assert.equal(errorCode(res), 'idempotency_key_reused');
    });

    it('validates input', async () => {
      assert.equal((await createOrder({ items: [] })).status, 400);
      assert.equal((await createOrder({ venueId: 'v1', items: 'burger' })).status, 400);
      assert.equal(
        (await createOrder({ venueId: 'v1', items: [{ itemId: 'burger', quantity: 0 }] })).status,
        400,
      );
      const res = await app.handle({
        method: 'POST',
        url: '/orders',
        headers: { 'Idempotency-Key': 'x' },
        body: {},
      });
      assert.equal(res.status, 401);
    });

    it('rejects items not on the venue menu', async () => {
      const res = await createOrder({ venueId: 'v1', items: [{ itemId: 'sushi', quantity: 1 }] });
      assert.equal(res.status, 422);
      assert.equal(errorCode(res), 'unknown_items');
    });
  });

  describe('participants', () => {
    it('joins on first PUT and shows a per-person breakdown', async () => {
      await createOrder();
      const res = await setItems('grp_1', ANNA, [{ itemId: 'fries', quantity: 2 }]);
      assert.equal(res.status, 200);

      const view = await getOrder('grp_1');
      assert.deepEqual(
        view.participants.map((p) => [p.customerId, p.subtotalCents]),
        [
          [HOST, 1000],
          [ANNA, 800],
        ],
      );
      assert.equal(view.totalCents, 1800);
    });

    it('merges the same item listed twice', async () => {
      await createOrder();
      await setItems('grp_1', ANNA, [
        { itemId: 'fries', quantity: 1 },
        { itemId: 'fries', quantity: 2 },
      ]);
      const anna = (await getOrder('grp_1')).participants.find((p) => p.customerId === ANNA)!;
      assert.deepEqual(
        anna.items.map((l) => [l.itemId, l.quantity]),
        [['fries', 3]],
      );
    });

    it('PUT replaces the cart (so items can be removed)', async () => {
      await createOrder();
      await setItems('grp_1', ANNA, [{ itemId: 'burger', quantity: 1 }]);
      await setItems('grp_1', ANNA, [{ itemId: 'fries', quantity: 1 }]);
      const anna = (await getOrder('grp_1')).participants.find((p) => p.customerId === ANNA)!;
      assert.deepEqual(
        anna.items.map((l) => l.itemId),
        ['fries'],
      );
    });

    it("cannot edit someone else's items", async () => {
      await createOrder();
      const res = await setItems('grp_1', HOST, [], ANNA);
      assert.equal(res.status, 403);
      assert.equal((await getOrder('grp_1')).totalCents, 1000);
    });

    it('an invalid item leaves the existing cart untouched', async () => {
      await createOrder();
      const res = await setItems('grp_1', HOST, [{ itemId: 'sushi', quantity: 1 }]);
      assert.equal(res.status, 422);
      assert.equal((await getOrder('grp_1')).totalCents, 1000);
    });

    it('404s for an unknown order', async () => {
      assert.equal((await setItems('nope', ANNA, [])).status, 404);
    });
  });

  describe('submit', () => {
    it('only the host can submit', async () => {
      await createOrder();
      const res = await submit('grp_1', ANNA);
      assert.equal(res.status, 403);
      assert.equal(errorCode(res), 'not_host');
      assert.equal((await getOrder('grp_1')).status, 'open');
    });

    it('locks the order after submit', async () => {
      await createOrder();
      const res = await submit('grp_1', HOST);
      assert.equal(res.status, 200);
      assert.equal((res.body as GroupOrderView).status, 'submitted');

      const edit = await setItems('grp_1', ANNA, [{ itemId: 'fries', quantity: 1 }]);
      assert.equal(edit.status, 409);
      assert.equal((await submit('grp_1', HOST)).status, 409);
    });

    it('rejects submitting an empty order', async () => {
      await createOrder({ venueId: 'v1', items: [] });
      assert.equal((await submit('grp_1', HOST)).status, 422);
    });

    it('an edit that is in flight when the host submits is rejected, not applied', async () => {
      // Menu lookups block until we release them, so we control the interleaving.
      let release!: () => void;
      const gate = new Promise<void>((r) => (release = r));
      const inner = new InMemoryMenuService({ v1: ITEMS });
      let blocking = false;
      const slowMenu: MenuService = {
        async getItem(venueId, itemId) {
          if (blocking) await gate;
          return inner.getItem(venueId, itemId);
        },
      };
      app = createApp({ menu: slowMenu, ids: sequentialIds('grp') });

      await createOrder();
      blocking = true;
      const pendingEdit = setItems('grp_1', ANNA, [{ itemId: 'fries', quantity: 1 }]); // passes first check, then waits
      assert.equal((await submit('grp_1', HOST)).status, 200);
      release();

      assert.equal((await pendingEdit).status, 409);
      const view = await getOrder('grp_1');
      assert.equal(view.participants.length, 1); // Anna's items never landed on a locked order
      assert.equal(view.totalCents, 1000);
    });
  });
});
