import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import type { Router } from '../../shared/http.ts';
import { InMemoryMenuRepository, createApp, type MenuItem } from './solution.ts';

type Page = { items: MenuItem[]; nextCursor: string | null };

describe('07 · menu catalog (solution)', () => {
  let repo: InMemoryMenuRepository;
  let app: Router;
  const list = async (qs = '') => (await app.handle({ method: 'GET', url: `/venues/v1/menu-items?${qs}` })) as { status: number; body: Page };
  const patch = (id: string, body: unknown, venue = 'v1') => app.handle({ method: 'PATCH', url: `/venues/${venue}/menu-items/${id}`, body });

  beforeEach(() => {
    repo = new InMemoryMenuRepository();
    app = createApp(repo);
  });

  it('pages through everything in (position, id) order without gaps or duplicates', async () => {
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const { body }: { body: Page } = await list(`limit=3${cursor ? `&cursor=${cursor}` : ''}`);
      seen.push(...body.items.map((i) => i.id));
      cursor = body.nextCursor;
    } while (cursor);
    assert.deepEqual(seen, ['m01', 'm02', 'm03', 'm04', 'm05', 'm06', 'm07', 'm08', 'm09', 'm10']);
  });

  it('is stable when an earlier item is deleted between pages', async () => {
    const first = (await list('limit=3')).body;
    await repo.delete('m01');
    const second = (await list(`limit=3&cursor=${first.nextCursor}`)).body;
    assert.deepEqual(second.items.map((i) => i.id), ['m04', 'm05', 'm06']);
  });

  it('filters by category, availability and accent-insensitive search', async () => {
    assert.deepEqual((await list('category=desserts&available=true')).body.items.map((i) => i.name), ['Crème brûlée', 'Tiramisù']);
    assert.deepEqual((await list('q=CREME')).body.items.map((i) => i.id), ['m06']);
    assert.deepEqual((await list('q=tiramisu')).body.items.map((i) => i.id), ['m07']);
  });

  it('never leaks another venue’s items', async () => {
    assert.ok(!(await list('q=secret')).body.items.length);
    assert.equal((await patch('x01', { priceCents: 1 })).status, 404);
  });

  it('validates query params', async () => {
    for (const qs of ['limit=0', 'limit=101', 'limit=abc', 'available=yes', 'cursor=garbage', `cursor=${Buffer.from('{"a":1}').toString('base64url')}`]) {
      assert.equal((await list(qs)).status, 400, qs);
    }
  });

  it('patches whitelisted fields and rejects bad patches', async () => {
    const res = await patch('m01', { priceCents: 1190, available: false });
    assert.equal(res.status, 200);
    assert.equal((res.body as MenuItem).priceCents, 1190);
    assert.equal((await repo.get('m01'))?.available, false);

    for (const body of [{}, { prize: 1 }, { priceCents: 9.5 }, { available: 'no' }, { name: ' ' }, [1]]) {
      assert.equal((await patch('m01', body)).status, 400, JSON.stringify(body));
    }
    assert.equal((await patch('nope', { available: true })).status, 404);
  });
});
