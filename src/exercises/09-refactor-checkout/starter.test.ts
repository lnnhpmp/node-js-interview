import { describe, it } from 'node:test';
// import assert from 'node:assert/strict';
// import { createApp, _reset } from './starter.ts';
//
// Step 1: write characterization tests against the legacy createApp. Several will be
// impossible without injecting dependencies, which is the point. Refactor until they're easy.

describe('09 · checkout refactor', () => {
  it.todo('server-side prices in integer cents; client price is ignored');
  it.todo('201 on success; response does not contain the card token');
  it.todo('out of stock → nothing is charged and no stock is decremented');
  it.todo('declined card → 402 and stock reservation released');
  it.todo('payment gateway error → 502/503, no internal details leaked');
  it.todo('saving fails after charge → refund issued');
  it.todo('email failure → order still succeeds (logged)');
  it.todo('charge uses an idempotency key');
  it.todo('invalid body → 400; unknown sku → 422');
});
