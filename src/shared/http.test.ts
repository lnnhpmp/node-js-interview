import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { NotFoundError, Router, ValidationError, ok } from './http.ts';

describe('Router', () => {
  const router = new Router()
    .get('/orders/:id', (req) => {
      if (req.params.id === 'missing') throw new NotFoundError('Order', req.params.id);
      if (req.params.id === 'boom') throw new Error('db password is hunter2');
      return ok({ id: req.params.id, verbose: req.query.verbose ?? null });
    })
    .post('/orders', (req) => {
      if (typeof req.body !== 'object' || req.body === null) throw new ValidationError('Body required');
      return { status: 201, body: req.body };
    });

  it('matches path params and query string', async () => {
    const res = await router.handle({ method: 'GET', url: '/orders/42?verbose=1' });
    assert.deepEqual(res, { status: 200, body: { id: '42', verbose: '1' } });
  });

  it('maps HttpErrors to their status and a consistent error body', async () => {
    const res = await router.handle({ method: 'GET', url: '/orders/missing' });
    assert.equal(res.status, 404);
    assert.deepEqual(res.body, { error: { code: 'not_found', message: "Order 'missing' not found" } });
  });

  it('hides unexpected errors behind a generic 500', async (t) => {
    t.mock.method(console, 'error', () => {});
    const res = await router.handle({ method: 'GET', url: '/orders/boom' });
    assert.equal(res.status, 500);
    assert.doesNotMatch(JSON.stringify(res.body), /hunter2/);
  });

  it('returns 404 for unknown routes and 405 for known paths with the wrong method', async () => {
    assert.equal((await router.handle({ method: 'GET', url: '/nope' })).status, 404);
    assert.equal((await router.handle({ method: 'DELETE', url: '/orders' })).status, 405);
  });

  it('runs middleware in registration order around the handler', async () => {
    const calls: string[] = [];
    const r = new Router()
      .use(async (_req, next) => {
        calls.push('a:before');
        const res = await next();
        calls.push('a:after');
        return res;
      })
      .use(async (_req, next) => {
        calls.push('b');
        return next();
      })
      .get('/', () => {
        calls.push('handler');
        return ok({});
      });
    await r.handle({ method: 'GET', url: '/' });
    assert.deepEqual(calls, ['a:before', 'b', 'handler', 'a:after']);
  });
});
