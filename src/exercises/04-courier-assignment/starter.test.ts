import { describe, it } from 'node:test';
// import assert from 'node:assert/strict';
// import { sequentialIds } from '../../shared/deps.ts';
// import { createApp } from './starter.ts';

describe('04 · courier assignment', () => {
  it.todo('assigns the nearest available courier within 5 km and marks them busy');
  it.todo('ties are broken deterministically (lowest id)');
  it.todo('nobody available → 202 queued; completion assigns queued orders FIFO');
  it.todo('a courier coming online / moving into range picks up a queued order');
  it.todo('a far-away head of queue does not block nearer orders behind it');
  it.todo('busy courier cannot go offline (409); clients cannot set busy (400)');
  it.todo('same orderId twice → 409; invalid coordinates → 400');
  it.todo('a new rule (cars only) is added without editing the nearest strategy');
});
