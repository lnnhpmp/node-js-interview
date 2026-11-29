import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { sequentialIds } from '../../shared/deps.ts';
import type { Router } from '../../shared/http.ts';
import {
  DispatchService,
  NearestCourierStrategy,
  createApp,
  onlyVehicles,
  seedCouriers,
  type Assignment,
} from './solution.ts';

// Near c1 (city centre). c2 is ~1.9 km away.
const CENTRE = { lat: 60.1702, lon: 24.9387 };
const TAMPERE = { lat: 61.4978, lon: 23.761 };

type Result = { status: string; assignment?: Assignment };

describe('04 · courier assignment (solution)', () => {
  let app: Router;
  const dispatch = (orderId: string, pickup = CENTRE) =>
    app.handle({ method: 'POST', url: '/assignments', body: { orderId, pickup } });
  const setStatus = (id: string, status: string) =>
    app.handle({ method: 'PUT', url: `/couriers/${id}/status`, body: { status } });

  beforeEach(() => {
    app = createApp({ ids: sequentialIds('as') });
  });

  it('assigns the nearest available courier and marks them busy', async () => {
    const res = await dispatch('o1');
    assert.equal(res.status, 201);
    const { assignment } = res.body as Result;
    assert.equal(assignment?.courierId, 'c1');
    assert.ok(assignment!.distanceMeters < 100);

    const second = (await dispatch('o2')).body as Result;
    assert.equal(second.assignment?.courierId, 'c2'); // c1 is busy now
  });

  it('queues with 202 when nobody is available, then assigns on completion (FIFO)', async () => {
    await dispatch('o1'); // c1
    await dispatch('o2'); // c2
    const queued = await dispatch('o3');
    assert.equal(queued.status, 202);
    await dispatch('o4');

    await app.handle({ method: 'POST', url: '/assignments/as_1/complete' });
    const o3 = (await app.handle({ method: 'GET', url: '/orders/o3/dispatch' })).body as Result;
    assert.equal(o3.status, 'assigned');
    assert.equal(o3.assignment?.courierId, 'c1');
    assert.equal(((await app.handle({ method: 'GET', url: '/orders/o4/dispatch' })).body as Result).status, 'queued');
  });

  it('does not assign couriers beyond 5 km or without a location', async () => {
    const res = await dispatch('far', TAMPERE);
    assert.equal(res.status, 202);
  });

  it('dispatches a queued order when a courier comes online nearby', async () => {
    await dispatch('far', TAMPERE);
    await setStatus('c3', 'available');
    await app.handle({ method: 'PUT', url: '/couriers/c3/location', body: { lat: 61.4979, lon: 23.7611 } });
    const res = (await app.handle({ method: 'GET', url: '/orders/far/dispatch' })).body as Result;
    assert.equal(res.assignment?.courierId, 'c3');
  });

  it('a far head-of-queue does not block orders behind it', async () => {
    await dispatch('o1');
    await dispatch('o2');
    await dispatch('far', TAMPERE);
    await dispatch('o3');
    await app.handle({ method: 'POST', url: '/assignments/as_1/complete' });
    assert.equal(((await app.handle({ method: 'GET', url: '/orders/o3/dispatch' })).body as Result).status, 'assigned');
  });

  it('protects courier status invariants', async () => {
    await dispatch('o1');
    assert.equal((await setStatus('c1', 'offline')).status, 409);
    assert.equal((await setStatus('c1', 'busy')).status, 400);
    assert.equal((await setStatus('nope', 'offline')).status, 404);
  });

  it('rejects dispatching the same order twice and validates input', async () => {
    await dispatch('o1');
    assert.equal((await dispatch('o1')).status, 409);
    assert.equal((await dispatch('', CENTRE)).status, 400);
    assert.equal((await app.handle({ method: 'POST', url: '/assignments', body: { orderId: 'x', pickup: { lat: 200, lon: 0 } } })).status, 400);
  });

  it('completion is idempotent', async () => {
    await dispatch('o1');
    const a = await app.handle({ method: 'POST', url: '/assignments/as_1/complete' });
    const b = await app.handle({ method: 'POST', url: '/assignments/as_1/complete' });
    assert.deepEqual(a, b);
  });

  it('supports new rules by composing filters, not editing the strategy', () => {
    const carsOnly = new DispatchService(seedCouriers(), new NearestCourierStrategy(5_000, [onlyVehicles(['car'])]), sequentialIds('as'));
    const result = carsOnly.dispatch({ orderId: 'o1', pickup: CENTRE });
    assert.equal(result.status === 'assigned' && result.assignment.courierId, 'c2');
  });
});
