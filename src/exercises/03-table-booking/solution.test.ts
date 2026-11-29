import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { FakeClock, sequentialIds } from '../../shared/deps.ts';
import type { Router } from '../../shared/http.ts';
import { InMemoryBookingRepository, createApp, type Booking, type Restaurant } from './solution.ts';

const ONE_TABLE: Restaurant[] = [
  { id: 'r1', tables: [{ id: 't4', seats: 4 }], opensAt: 18 * 60, closesAt: 22 * 60, slotMinutes: 30, bookingMinutes: 90 },
];

describe('03 · table booking (solution)', () => {
  let app: Router;
  let repo: InMemoryBookingRepository;

  const book = (body: Record<string, unknown>, restaurant = 'r1') =>
    app.handle({
      method: 'POST',
      url: `/restaurants/${restaurant}/bookings`,
      body: { customerName: 'Ana', partySize: 2, startsAt: '2026-01-02T18:00:00Z', ...body },
    });
  const codeOf = (res: { body?: unknown }) => (res.body as { error: { code: string } }).error.code;

  beforeEach(() => {
    repo = new InMemoryBookingRepository();
    app = createApp({ repo, clock: new FakeClock('2026-01-01T12:00:00Z'), ids: sequentialIds('bk') });
  });

  it('books the smallest table that fits', async () => {
    const res = await book({ partySize: 3 });
    assert.equal(res.status, 201);
    const b = res.body as Booking;
    assert.equal(b.tableId, 't4');
    assert.equal(b.endsAt, '2026-01-02T19:30:00.000Z');

    assert.equal(((await book({ partySize: 2 })).body as Booking).tableId, 't2a');
    assert.equal(((await book({ partySize: 2 })).body as Booking).tableId, 't2b');
  });

  it('falls back to a bigger table and then returns 409 no_availability', async () => {
    for (const expected of ['t2a', 't2b', 't4', 't8']) {
      assert.equal(((await book({ partySize: 2 })).body as Booking).tableId, expected);
    }
    const full = await book({ partySize: 2 });
    assert.equal(full.status, 409);
    assert.equal(codeOf(full), 'no_availability');
  });

  it('treats overlap as half-open: back-to-back is fine, partial overlap is not', async () => {
    app = createApp({ restaurants: ONE_TABLE, repo, clock: new FakeClock('2026-01-01T12:00:00Z') });
    assert.equal((await book({ startsAt: '2026-01-02T18:00:00Z' })).status, 201);
    assert.equal((await book({ startsAt: '2026-01-02T19:00:00Z' })).status, 409);
    assert.equal((await book({ startsAt: '2026-01-02T19:30:00Z' })).status, 201);
  });

  it('rejects invalid input with 400 and rule violations with 422', async () => {
    assert.equal((await book({ partySize: 0 })).status, 400);
    assert.equal((await book({ startsAt: 'tomorrow-ish' })).status, 400);
    assert.equal((await book({ customerName: ' ' })).status, 400);

    assert.equal(codeOf(await book({ startsAt: '2025-12-31T18:00:00Z' })), 'start_in_past');
    assert.equal(codeOf(await book({ startsAt: '2026-01-02T18:15:00Z' })), 'invalid_slot');
    assert.equal(codeOf(await book({ startsAt: '2026-01-02T21:00:00Z' })), 'outside_opening_hours');
    assert.equal(codeOf(await book({ startsAt: '2026-01-02T10:30:00Z' })), 'outside_opening_hours');
    assert.equal(codeOf(await book({ partySize: 9 })), 'party_too_large');
    assert.equal((await book({}, 'nope')).status, 404);
  });

  it('never double-books under concurrent requests for the last table', async () => {
    app = createApp({ restaurants: ONE_TABLE, repo, clock: new FakeClock('2026-01-01T12:00:00Z') });
    const results = await Promise.all([book({}), book({}), book({})]);
    assert.deepEqual(results.map((r) => r.status).sort(), [201, 409, 409]);
    assert.equal(repo.all().length, 1);
  });

  it('lists availability, excluding slots that are booked out or in the past', async () => {
    app = createApp({ restaurants: ONE_TABLE, repo, clock: new FakeClock('2026-01-02T18:10:00Z') });
    await book({ startsAt: '2026-01-02T19:00:00Z' });
    const res = await app.handle({ method: 'GET', url: '/restaurants/r1/availability?date=2026-01-02&partySize=2' });
    assert.equal(res.status, 200);
    // 18:00 is in the past; 19:00 is booked until 20:30, which blocks the 18:30–20:00 slots
    assert.deepEqual((res.body as { slots: string[] }).slots, ['2026-01-02T20:30:00.000Z']);
  });

  it('validates availability query params', async () => {
    const q = (s: string) => app.handle({ method: 'GET', url: `/restaurants/r1/availability?${s}` });
    assert.equal((await q('date=2026-02-31&partySize=2')).status, 400);
    assert.equal((await q('date=2026-01-02&partySize=abc')).status, 400);
    assert.deepEqual(((await q('date=2026-01-02&partySize=20')).body as { slots: string[] }).slots, []);
  });

  it('cancelling frees the table and is idempotent', async () => {
    app = createApp({ restaurants: ONE_TABLE, repo, clock: new FakeClock('2026-01-01T12:00:00Z'), ids: sequentialIds('bk') });
    await book({});
    assert.equal((await book({})).status, 409);
    assert.equal((await app.handle({ method: 'DELETE', url: '/bookings/bk_1' })).status, 204);
    assert.equal((await app.handle({ method: 'DELETE', url: '/bookings/bk_1' })).status, 204);
    assert.equal((await book({})).status, 201);
    assert.equal((await app.handle({ method: 'DELETE', url: '/bookings/nope' })).status, 404);
  });
});
