import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DeliveryNotAvailableError,
  HELSINKI_VENUE,
  createApp,
  deliveryFee,
  haversineMeters,
  type VenueProvider,
} from './solution.ts';

const url = (q: Record<string, string>) =>
  `/api/v1/delivery-order-price?${new URLSearchParams(q).toString()}`;

const BASE = {
  venue_slug: HELSINKI_VENUE.slug,
  cart_value: '1000',
  user_lat: '60.17094',
  user_lon: '24.93087',
};

describe('01 · delivery fee: pure pricing', () => {
  it('computes haversine distance in whole meters', () => {
    assert.equal(haversineMeters({ lat: 60.17094, lon: 24.93087 }, HELSINKI_VENUE.location), 177);
    assert.equal(haversineMeters(HELSINKI_VENUE.location, HELSINKI_VENUE.location), 0);
  });

  it('uses min-inclusive / max-exclusive range boundaries', () => {
    assert.equal(deliveryFee(HELSINKI_VENUE, 0), 190);
    assert.equal(deliveryFee(HELSINKI_VENUE, 499), 190);
    assert.equal(deliveryFee(HELSINKI_VENUE, 500), 290);
    assert.equal(deliveryFee(HELSINKI_VENUE, 1500), 390 + 150);
    assert.equal(deliveryFee(HELSINKI_VENUE, 1999), 390 + 200);
  });

  it('throws DeliveryNotAvailableError from the max=0 range onwards', () => {
    assert.throws(() => deliveryFee(HELSINKI_VENUE, 2000), DeliveryNotAvailableError);
    assert.throws(() => deliveryFee(HELSINKI_VENUE, 50_000), DeliveryNotAvailableError);
  });
});

describe('01 · delivery fee: API', () => {
  it('returns the full price breakdown', async () => {
    const res = await createApp().handle({ method: 'GET', url: url(BASE) });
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

  it('adds a small-order surcharge below the minimum', async () => {
    const res = await createApp().handle({ method: 'GET', url: url({ ...BASE, cart_value: '800' }) });
    assert.equal(res.status, 200);
    const body = res.body as { small_order_surcharge: number; total_price: number };
    assert.equal(body.small_order_surcharge, 200);
    assert.equal(body.total_price, 800 + 200 + 190);
  });

  it('reports every invalid field at once', async () => {
    const res = await createApp().handle({
      method: 'GET',
      url: url({ cart_value: '10.5', user_lat: '91', user_lon: 'abc' }),
    });
    assert.equal(res.status, 400);
    const fields = (res.body as { error: { details: { field: string }[] } }).error.details.map(
      (d) => d.field,
    );
    assert.deepEqual(fields.sort(), ['cart_value', 'user_lat', 'user_lon', 'venue_slug']);
  });

  it('returns 404 for an unknown venue', async () => {
    const res = await createApp().handle({ method: 'GET', url: url({ ...BASE, venue_slug: 'nope' }) });
    assert.equal(res.status, 404);
  });

  it('returns 422 delivery_not_available when too far', async () => {
    const res = await createApp().handle({
      method: 'GET',
      url: url({ ...BASE, user_lat: '60.2', user_lon: '24.95' }),
    });
    assert.equal(res.status, 422);
    assert.equal((res.body as { error: { code: string } }).error.code, 'delivery_not_available');
  });

  it('returns 503 without leaking details when the venue service fails', async (t) => {
    t.mock.method(console, 'error', () => {});
    const broken: VenueProvider = {
      getVenue: async () => {
        throw new Error('ECONNREFUSED 10.0.0.12:5432');
      },
    };
    const res = await createApp(broken).handle({ method: 'GET', url: url(BASE) });
    assert.equal(res.status, 503);
    assert.doesNotMatch(JSON.stringify(res.body), /ECONNREFUSED/);
  });
});
