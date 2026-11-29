import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DeliveryNotAvailableError,
  HELSINKI_VENUE,
  createApp,
  getDeliveryFee,
  getDistance,
  getSmallOrderSurcharge,
  type Venue,
  type VenueProvider,
} from './starter.ts';

const url = (q: Record<string, string>) =>
  `/api/v1/delivery-order-price?${new URLSearchParams(q).toString()}`;

const BASE = {
  venue_slug: HELSINKI_VENUE.slug,
  cart_value: '1000',
  user_lat: '60.17094',
  user_lon: '24.93087',
};

const get = (q: Record<string, string>, app = createApp()) =>
  app.handle({ method: 'GET', url: url(q) });

type ErrorBody = { error: { code: string; message: string; details?: unknown } };

describe('01 · delivery fee: pure pricing', () => {
  it('distance between user and venue is rounded to whole meters', () => {
    const d = getDistance(HELSINKI_VENUE.location, { lat: 60.17094, lon: 24.93087 });
    assert.equal(d, 177);
    assert.ok(Number.isInteger(d));
    assert.equal(getDistance(HELSINKI_VENUE.location, HELSINKI_VENUE.location), 0);
  });

  it('fee at range boundaries: 0, 499, 500, 1499, 1500 m', () => {
    // basePrice 190; ranges [0,500) a=0, [500,1000) a=100, [1000,1500) a=200, [1500,2000) a=200 b=1
    assert.equal(getDeliveryFee(0, HELSINKI_VENUE), 190);
    assert.equal(getDeliveryFee(499, HELSINKI_VENUE), 190);
    assert.equal(getDeliveryFee(500, HELSINKI_VENUE), 290);
    assert.equal(getDeliveryFee(1000, HELSINKI_VENUE), 390);
    assert.equal(getDeliveryFee(1499, HELSINKI_VENUE), 390);
    assert.equal(getDeliveryFee(1500, HELSINKI_VENUE), 390 + 150);
    assert.equal(getDeliveryFee(1999, HELSINKI_VENUE), 390 + 200);
  });

  it('rounds the distance component with Math.round', () => {
    // b * distance / 10 = 1 * 1505 / 10 = 150.5 → 151
    assert.equal(getDeliveryFee(1505, HELSINKI_VENUE), 390 + 151);
    // 1504 / 10 = 150.4 → 150
    assert.equal(getDeliveryFee(1504, HELSINKI_VENUE), 390 + 150);
  });

  it('distance >= the max=0 range is not deliverable', () => {
    assert.throws(() => getDeliveryFee(2000, HELSINKI_VENUE), DeliveryNotAvailableError);
    assert.throws(
      () => getDeliveryFee(50_000, HELSINKI_VENUE),
      (err: unknown) => err instanceof DeliveryNotAvailableError && err.distance === 50_000,
    );
  });

  it('small-order surcharge = minimum - cart value, never negative', () => {
    assert.equal(getSmallOrderSurcharge(HELSINKI_VENUE, 0), 1000);
    assert.equal(getSmallOrderSurcharge(HELSINKI_VENUE, 800), 200);
    assert.equal(getSmallOrderSurcharge(HELSINKI_VENUE, 999), 1);
    assert.equal(getSmallOrderSurcharge(HELSINKI_VENUE, 1000), 0);
    assert.equal(getSmallOrderSurcharge(HELSINKI_VENUE, 5000), 0);
  });
});

describe('01 · delivery fee: API', () => {
  it('happy path returns total_price, small_order_surcharge, cart_value, delivery', async () => {
    const res = await get(BASE);
    assert.deepEqual(res, {
      status: 200,
      body: {
        total_price: 1190,
        small_order_surcharge: 0,
        cart_value: 1000,
        delivery: { fee: 190, distance: 177 },
      },
    });
  });

  it('adds the small-order surcharge to the total', async () => {
    const res = await get({ ...BASE, cart_value: '800' });
    assert.equal(res.status, 200);
    const body = res.body as { small_order_surcharge: number; total_price: number };
    assert.equal(body.small_order_surcharge, 200);
    assert.equal(body.total_price, 800 + 200 + 190);
  });

  it('accepts cart_value=0', async () => {
    const res = await get({ ...BASE, cart_value: '0' });
    assert.equal(res.status, 200);
    assert.equal((res.body as { total_price: number }).total_price, 0 + 1000 + 190);
  });

  it('missing params / non-integer cart_value / out-of-range lat/lon → 400 with all fields', async () => {
    const missing = await get({});
    assert.equal(missing.status, 400);
    const missingBody = missing.body as ErrorBody;
    assert.equal(missingBody.error.code, 'validation_error');
    assert.deepEqual(
      (missingBody.error.details as { field: string }[]).map((e) => e.field).sort(),
      ['cart_value', 'user_lat', 'user_lon', 'venue_slug'],
    );

    const invalid = await get({ ...BASE, cart_value: '10.5', user_lat: '91', user_lon: '-181' });
    assert.equal(invalid.status, 400);
    assert.deepEqual(
      ((invalid.body as ErrorBody).error.details as { field: string }[]).map((e) => e.field).sort(),
      ['cart_value', 'user_lat', 'user_lon'],
    );

    for (const bad of [{ cart_value: '-1' }, { cart_value: 'abc' }, { user_lat: 'north' }]) {
      const res = await get({ ...BASE, ...bad });
      assert.equal(res.status, 400, `expected 400 for ${JSON.stringify(bad)}`);
    }
  });

  it('accepts lat/lon at the inclusive bounds', async () => {
    // Valid input, so it passes validation; it's just far away → not a 400.
    const res = await get({ ...BASE, user_lat: '-90', user_lon: '180' });
    assert.notEqual(res.status, 400);
  });

  it('unknown venue_slug → 404', async () => {
    const res = await get({ ...BASE, venue_slug: 'no-such-venue' });
    assert.equal(res.status, 404);
    assert.equal((res.body as ErrorBody).error.code, 'not_found');
  });

  it('out of delivery range → your chosen status + error code', async () => {
    // ~0.03° latitude north of the venue ≈ 3.3 km, past the 2000 m cut-off.
    const res = await get({ ...BASE, user_lat: '60.20012', user_lon: '24.92813512' });
    assert.equal(res.status, 422);
    const body = res.body as ErrorBody;
    assert.equal(body.error.code, 'delivery_not_available');
    const { distance } = body.error.details as { distance: number };
    assert.ok(distance >= 2000);
  });

  it('venue provider throws → 503, upstream message not leaked', async () => {
    const secret = 'ECONNREFUSED 10.0.0.7:5432 password=hunter2';
    const failing: VenueProvider = {
      getVenue: async () => {
        throw new Error(secret);
      },
    };
    const originalError = console.error;
    console.error = () => {}; // keep test output quiet
    try {
      const res = await get(BASE, createApp(failing));
      assert.equal(res.status, 503);
      assert.equal((res.body as ErrorBody).error.code, 'service_unavailable');
      assert.ok(!JSON.stringify(res.body).includes(secret));
    } finally {
      console.error = originalError;
    }
  });

  it('uses the venue config returned by the provider', async () => {
    const custom: Venue = { ...HELSINKI_VENUE, slug: 'custom', basePrice: 500 };
    const provider: VenueProvider = {
      getVenue: async (slug) => (slug === 'custom' ? custom : null),
    };
    const res = await get({ ...BASE, venue_slug: 'custom' }, createApp(provider));
    assert.equal(res.status, 200);
    assert.deepEqual((res.body as { delivery: unknown }).delivery, { fee: 500, distance: 177 });
  });
});
