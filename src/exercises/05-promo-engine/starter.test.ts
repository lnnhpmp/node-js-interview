import { describe, it } from 'node:test';
// import assert from 'node:assert/strict';
// import { FakeClock } from '../../shared/deps.ts';
// import { createApp } from './starter.ts';

describe('05 · promo engine', () => {
  it.todo('stackable promos combine; codes are case-insensitive');
  it.todo('unknown / ineligible codes land in rejected[] with a reason, request still 200');
  it.todo('valid_between: from inclusive, to exclusive');
  it.todo('a non-stackable promo applies alone; others rejected as not_stackable');
  it.todo('percentage cap; subtotal discounts never exceed the subtotal');
  it.todo('duplicate codes are applied once');
  it.todo('invalid request body → 400');
});
