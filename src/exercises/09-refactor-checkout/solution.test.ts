import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { sequentialIds } from '../../shared/deps.ts';
import type { Router } from '../../shared/http.ts';
import {
  CATALOG,
  InMemoryInventory,
  PaymentDeclinedError,
  createApp,
  type Order,
  type PaymentGateway,
} from './solution.ts';

const BODY = {
  customerId: 'c1',
  email: 'ana@example.com',
  cardToken: 'tok_visa',
  items: [
    { sku: 'burger', quantity: 2, price: 0.01 }, // client price must be ignored
    { sku: 'fries', quantity: 1 },
  ],
};

describe('09 · refactored checkout (solution)', () => {
  let inventory: InMemoryInventory;
  let charges: { amountCents: number; idempotencyKey: string }[];
  let refunds: string[];
  let saved: Order[];
  let emails: string[];
  let logs: unknown[];
  let payments: PaymentGateway;
  let app: Router;

  const build = (overrides: Parameters<typeof createApp>[0] = {}) =>
    createApp({
      catalog: { find: (sku) => CATALOG[sku] },
      inventory,
      payments,
      orders: { save: async (o) => void saved.push(o) },
      notifier: { orderConfirmed: async (email) => void emails.push(email) },
      ids: sequentialIds('ord'),
      logger: { error: (...a: unknown[]) => void logs.push(a), warn: (...a: unknown[]) => void logs.push(a) },
      ...overrides,
    });
  const checkout = (body: unknown = BODY) => app.handle({ method: 'POST', url: '/checkout', body });

  beforeEach(() => {
    inventory = new InMemoryInventory({ burger: 10, fries: 5, shake: 0 });
    charges = [];
    refunds = [];
    saved = [];
    emails = [];
    logs = [];
    payments = {
      charge: async (req) => {
        if (req.cardToken === 'tok_declined') throw new PaymentDeclinedError();
        if (req.cardToken === 'tok_gateway_down') throw new Error('ETIMEDOUT gateway.internal');
        charges.push(req);
        return { chargeId: `ch_${charges.length}` };
      },
      refund: async (id) => void refunds.push(id),
    };
    app = build();
  });

  it('prices from the catalog in integer cents and returns 201 without the card token', async () => {
    const res = await checkout();
    assert.equal(res.status, 201);
    assert.equal((res.body as Order).totalCents, 2 * 1190 + 450);
    assert.doesNotMatch(JSON.stringify(res.body), /tok_visa/);
    assert.deepEqual(charges, [{ amountCents: 2830, cardToken: 'tok_visa', idempotencyKey: 'ord_1' }]);
    assert.equal(inventory.stock.burger, 8);
    assert.equal(saved.length, 1);
    assert.deepEqual(emails, ['ana@example.com']);
  });

  it('out of stock: 409, nothing charged, no stock touched (all-or-nothing)', async () => {
    const res = await checkout({ ...BODY, items: [{ sku: 'burger', quantity: 1 }, { sku: 'shake', quantity: 1 }] });
    assert.equal(res.status, 409);
    assert.deepEqual((res.body as { error: { details: unknown } }).error.details, { skus: ['shake'] });
    assert.equal(charges.length, 0);
    assert.equal(inventory.stock.burger, 10);
  });

  it('declined card: 402 and the reservation is released', async () => {
    const res = await checkout({ ...BODY, cardToken: 'tok_declined' });
    assert.equal(res.status, 402);
    assert.equal(inventory.stock.burger, 10);
    assert.equal(saved.length, 0);
  });

  it('gateway outage: 502 without leaking internals, reservation released', async () => {
    const res = await checkout({ ...BODY, cardToken: 'tok_gateway_down' });
    assert.equal(res.status, 502);
    assert.doesNotMatch(JSON.stringify(res.body), /ETIMEDOUT|internal/);
    assert.equal(inventory.stock.fries, 5);
  });

  it('save fails after charging: refund + release + generic 500', async (t) => {
    t.mock.method(console, 'error', () => {});
    app = build({ orders: { save: async () => Promise.reject(new Error('deadlock detected')) } });
    const res = await checkout();
    assert.equal(res.status, 500);
    assert.deepEqual(refunds, ['ch_1']);
    assert.equal(inventory.stock.burger, 10);
    assert.doesNotMatch(JSON.stringify(res.body), /deadlock/);
  });

  it('notification failure does not fail a paid order', async () => {
    app = build({ notifier: { orderConfirmed: async () => Promise.reject(new Error('SMTP down')) } });
    const res = await checkout();
    assert.equal(res.status, 201);
    await new Promise((r) => setImmediate(r));
    assert.equal(logs.length, 1);
  });

  it('validates input; unknown sku is 422; duplicate lines are merged', async () => {
    for (const body of [{}, { ...BODY, items: [] }, { ...BODY, items: [{ sku: 'burger', quantity: -1 }] }, { ...BODY, email: 'nope' }]) {
      assert.equal((await checkout(body)).status, 400, JSON.stringify(body));
    }
    assert.equal((await checkout({ ...BODY, items: [{ sku: 'caviar', quantity: 1 }] })).status, 422);

    const res = await checkout({ ...BODY, items: [{ sku: 'fries', quantity: 1 }, { sku: 'fries', quantity: 2 }] });
    assert.deepEqual((res.body as Order).lines.map((l) => [l.sku, l.quantity]), [['fries', 3]]);
  });
});
