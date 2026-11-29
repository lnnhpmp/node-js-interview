import { describe, it } from 'node:test';
// import assert from 'node:assert/strict';
// import { createApp } from './starter.ts';

describe('00 · API skeleton', () => {
  it.todo('POST /venues creates a venue and returns 201 with { id, name }');
  it.todo('GET /venues/:id returns the venue');
  it.todo('POST /venues with a missing/blank/non-string name returns 400');
  it.todo('GET /venues/:id for an unknown id returns 404 with { error: { code, message } }');
  it.todo('unknown routes return 404');
  it.todo('an unexpected exception returns 500 without leaking its message');
});
