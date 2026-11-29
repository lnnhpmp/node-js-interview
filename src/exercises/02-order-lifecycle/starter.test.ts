import { describe, it } from 'node:test';
// import assert from 'node:assert/strict';
// import { FakeClock, sequentialIds } from '../../shared/deps.ts';
// import { createApp, InMemoryOrderRepository } from './starter.ts';

describe('02 · order lifecycle', () => {
  it.todo('POST /orders creates an order: 201, Location header, server-computed totalCents');
  it.todo('invalid body (no items, quantity 0, negative price, missing ids) → 400');
  it.todo('missing Idempotency-Key → 400');
  it.todo('same key + same body → same response, only one order stored');
  it.todo('same key + different body → 422');
  it.todo('concurrent requests with the same key create exactly one order');
  it.todo('placed → accepted → picked_up → delivered, with history and version bumps');
  it.todo('illegal transition (placed → delivered, cancelled → accepted) → 409 invalid_transition');
  it.todo('stale expectedVersion → 409 version_conflict');
  it.todo('unknown order → 404, unknown status → 400');
});
