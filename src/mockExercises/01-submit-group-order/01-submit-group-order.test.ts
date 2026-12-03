import assert from 'node:assert';
import { beforeEach, describe, it } from 'node:test';
import {
  createApp,
  GroupOrderService,
  IdempotencyStore,
  InMemoryMenuService,
} from './01-submit-group-order.ts';
import type { Router } from '../../shared/http.ts';

const BODY = {
  venueId: 'venue1',
  itemIds: ['burger', 'fries'],
  customerId: 'customer1',
};

const menuServiceMock = new InMemoryMenuService({
  venue1: [
    { id: 'burger', name: 'Burger', priceCents: 500 },
    { id: 'fries', name: 'Fries', priceCents: 300 },
  ],
});

describe('submit group order', () => {
  let app: Router;
  let menuService: any;
  let idempotencyStore: any;
  let orders: any;
  const idGenerator = () => 'order1';

  const createOrder = (key: string, body: unknown = BODY) =>
    app.handle({ method: 'POST', url: '/orders', headers: { 'Idempotency-Key': key }, body });
  const updateItems = (id: string, customerId: string, itemIds: string[]) =>
    app.handle({
      method: 'PUT',
      url: `/orders/${id}/participants/${customerId}/items`,
      body: { itemIds },
    });
  const submitOrder = (id: string, customerId: string) =>
    app.handle({ method: 'POST', url: `/orders/${id}/submit`, body: { customerId } });

  beforeEach(() => {
    menuService = menuServiceMock;
    idempotencyStore = new IdempotencyStore();
    orders = new GroupOrderService(menuService, idGenerator);
    app = createApp({ menuService, idGenerator, orders, idempotencyStore });
  });

  it('non host cannot submit the order', async () => {
    const res = await createOrder('key1');
    assert.equal(res.status, 201);
    const orderId = (res.body as any).id;

    const submitRes = await submitOrder(orderId, 'customer2');
    assert.equal(submitRes.status, 403);
    assert.equal((submitRes.body as any).error.code, 'not_host');
  });
});
