import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { FakeClock } from '../../shared/deps.ts';
import { PROMOTIONS, PromotionEngine, createApp, type PromoContext, type QuoteResult } from './solution.ts';

const CTX: PromoContext = {
  customerId: 'c1',
  venueId: 'v1',
  subtotalCents: 3000,
  deliveryFeeCents: 390,
  now: new Date('2026-11-01T12:00:00Z'),
  previousOrders: 0,
};
const engine = new PromotionEngine(PROMOTIONS);
const quote = (codes: string[], ctx: Partial<PromoContext> = {}) => engine.quote(codes, { ...CTX, ...ctx });

describe('05 · promo engine (solution)', () => {
  it('applies stackable promos together, case-insensitively', () => {
    const q = quote(['welcome10', 'FreeDelivery']);
    assert.deepEqual(q.discounts, [
      { code: 'WELCOME10', amountCents: 300 },
      { code: 'FREEDELIVERY', amountCents: 390 },
    ]);
    assert.equal(q.totalCents, 2700);
    assert.deepEqual(q.rejected, []);
  });

  it('rejects unknown and ineligible codes with reasons instead of failing', () => {
    const q = quote(['NOPE', 'WELCOME10', 'FREEDELIVERY', 'PIZZA2'], { previousOrders: 3, subtotalCents: 1000 });
    assert.deepEqual(q.rejected, [
      { code: 'NOPE', reason: 'unknown_code' },
      { code: 'WELCOME10', reason: 'not_first_order' },
      { code: 'FREEDELIVERY', reason: 'min_subtotal_not_met' },
      { code: 'PIZZA2', reason: 'venue_not_eligible' },
    ]);
    assert.equal(q.totalCents, 1390);
  });

  it('respects date windows (from inclusive, to exclusive)', () => {
    assert.equal(quote(['BLACKFRIDAY'], { now: new Date('2026-11-27T00:00:00Z') }).discounts.length, 1);
    assert.deepEqual(quote(['BLACKFRIDAY'], { now: new Date('2026-11-28T00:00:00Z') }).rejected, [
      { code: 'BLACKFRIDAY', reason: 'not_active' },
    ]);
  });

  it('a non-stackable promo applies alone', () => {
    const q = quote(['WELCOME10', 'BLACKFRIDAY', 'FIVER'], { now: new Date('2026-11-27T10:00:00Z') });
    assert.deepEqual(q.discounts, [{ code: 'BLACKFRIDAY', amountCents: 900 }]);
    assert.deepEqual(q.rejected.map((r) => [r.code, r.reason]), [
      ['WELCOME10', 'not_stackable'],
      ['FIVER', 'not_stackable'],
    ]);
  });

  it('caps percentage discounts and never takes the subtotal below zero', () => {
    assert.deepEqual(quote(['WELCOME10'], { subtotalCents: 50_000 }).discounts, [{ code: 'WELCOME10', amountCents: 1000 }]);
    const small = new PromotionEngine([
      { code: 'BIG', type: 'fixed', value: 5000, stackable: true, conditions: [] },
      { code: 'MORE', type: 'fixed', value: 100, stackable: true, conditions: [] },
    ]).quote(['BIG', 'MORE'], { ...CTX, subtotalCents: 1200 });
    assert.deepEqual(small.discounts, [
      { code: 'BIG', amountCents: 1200 },
      { code: 'MORE', amountCents: 0 },
    ]);
    assert.equal(small.totalCents, 390);
  });

  it('applies a duplicated code once', () => {
    assert.equal(quote(['FIVER', 'fiver', ' FIVER ']).discounts.length, 1);
  });

  it('works end-to-end over HTTP with history and clock', async () => {
    const app = createApp({ clock: new FakeClock('2026-11-01T12:00:00Z') });
    const res = await app.handle({
      method: 'POST',
      url: '/checkout/quote',
      body: { customerId: 'c2', venueId: 'v-pizza', subtotalCents: 2500, deliveryFeeCents: 390, promoCodes: ['WELCOME10', 'PIZZA2'] },
    });
    assert.equal(res.status, 200);
    const body = res.body as QuoteResult;
    assert.deepEqual(body.discounts, [{ code: 'PIZZA2', amountCents: 200 }]);
    assert.deepEqual(body.rejected, [{ code: 'WELCOME10', reason: 'not_first_order' }]);

    const bad = await app.handle({ method: 'POST', url: '/checkout/quote', body: { subtotalCents: -1, promoCodes: 'X' } });
    assert.equal(bad.status, 400);
  });
});
