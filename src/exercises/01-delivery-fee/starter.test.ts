import { describe, it } from 'node:test';
// import assert from 'node:assert/strict';
// import { createApp, HELSINKI_VENUE } from './starter.ts';

describe('01 · delivery fee: pure pricing', () => {
  it.todo('distance between user and venue is rounded to whole meters');
  it.todo('fee at range boundaries: 0, 499, 500, 1499, 1500 m');
  it.todo('distance >= the max=0 range is not deliverable');
  it.todo('small-order surcharge = minimum - cart value, never negative');
});

describe('01 · delivery fee: API', () => {
  it.todo('happy path returns total_price, small_order_surcharge, cart_value, delivery');
  it.todo('missing params / non-integer cart_value / out-of-range lat/lon → 400 with all fields');
  it.todo('unknown venue_slug → 404');
  it.todo('out of delivery range → your chosen status + error code');
  it.todo('venue provider throws → 503, upstream message not leaked');
});
