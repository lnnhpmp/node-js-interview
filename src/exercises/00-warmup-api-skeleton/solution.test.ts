import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createApp } from './solution.ts';

describe('00 · API skeleton (solution)', () => {
  it('creates and fetches a venue', async () => {
    const app = createApp();
    const created = await app.handle({ method: 'POST', url: '/venues', body: { name: ' Pizza Place ' } });
    assert.equal(created.status, 201);
    assert.deepEqual(created.body, { id: '1', name: 'Pizza Place' });

    const fetched = await app.handle({ method: 'GET', url: '/venues/1' });
    assert.deepEqual(fetched, { status: 200, body: { id: '1', name: 'Pizza Place' } });
  });

  it('rejects a missing or blank name with 400', async () => {
    const app = createApp();
    for (const body of [undefined, {}, { name: '   ' }, { name: 42 }]) {
      const res = await app.handle({ method: 'POST', url: '/venues', body });
      assert.equal(res.status, 400, JSON.stringify(body));
    }
  });

  it('returns 404 with the standard error shape for an unknown venue', async () => {
    const res = await createApp().handle({ method: 'GET', url: '/venues/999' });
    assert.equal(res.status, 404);
    assert.deepEqual(res.body, { error: { code: 'not_found', message: "Venue '999' not found" } });
  });

  it('returns 404 for unknown routes', async () => {
    const res = await createApp().handle({ method: 'GET', url: '/nope?x=1' });
    assert.equal(res.status, 404);
  });
});
