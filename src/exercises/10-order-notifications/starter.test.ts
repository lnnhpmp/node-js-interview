import { describe, it } from 'node:test';
// import assert from 'node:assert/strict';
// import { createApp, FakeChannel, InMemoryPreferences } from './starter.ts';

describe('10 · order notifications', () => {
  it.todo('events reach only interested subscribers; 202 with a delivery report');
  it.todo('duplicate eventId → processed once, 200 { duplicate: true }');
  it.todo('opted-out customer → push is "skipped", not "failed"');
  it.todo('flaky subscriber is retried with backoff and succeeds');
  it.todo('a permanently failing subscriber does not affect others and is dead-lettered');
  it.todo('invalid events → 400');
});
