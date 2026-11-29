import { describe, it } from 'node:test';
// import assert from 'node:assert/strict';
// import { FakeClock, sequentialIds } from '../../shared/deps.ts';
// import { createApp, InMemoryBookingRepository } from './starter.ts';

describe('03 · table booking', () => {
  it.todo('books the smallest table that fits the party');
  it.todo('falls back to bigger tables, then 409 no_availability when full');
  it.todo('back-to-back bookings are allowed; partial overlaps are not');
  it.todo('400 for malformed input; 422 for past / misaligned / outside opening hours');
  it.todo('party larger than every table → your chosen status');
  it.todo('three concurrent requests for the last table → exactly one 201');
  it.todo('availability excludes past slots and booked-out slots');
  it.todo('cancel frees the table; cancelling twice is safe; unknown id → 404');
});
