import { describe, it } from 'node:test';
// import assert from 'node:assert/strict';
// import { createApp, InMemoryMenuRepository } from './starter.ts';

describe('07 · menu catalog', () => {
  it.todo('following nextCursor visits every item exactly once, in (position, id) order');
  it.todo('deleting an earlier item between pages does not skip or duplicate');
  it.todo('filters: category, available, q (case + accent insensitive)');
  it.todo('another venue’s items are invisible (list) and 404 (patch)');
  it.todo('invalid limit / available / cursor → 400');
  it.todo('PATCH updates allowed fields; empty, unknown or badly-typed fields → 400');
});
