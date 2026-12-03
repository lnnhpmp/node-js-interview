import {
  HttpError,
  Router,
  UnprocessableError,
  ValidationError,
  ConflictError,
  ok,
  created,
  noContent,
  ForbiddenError,
} from '../../shared/http.ts';
import { randomId, type IdGenerator } from '../../shared/deps.ts';

interface MenuItem {
  id: string;
  name: string;
  priceCents: number;
}

const MENU: Record<string, MenuItem> = {
  burger: { id: 'burger', name: 'Cheeseburger', priceCents: 1190 },
  fries: { id: 'fries', name: 'Fries', priceCents: 450 },
  shake: { id: 'shake', name: 'Milkshake', priceCents: 590 },
};

export class IdempotencyStore {
  private readonly store = new Map<string, { fingerprint: string; response: any }>();
  async execute(key: string, fingerprint: string, action: () => Promise<any>): Promise<any> {
    const existing = this.store.get(key);
    if (existing) {
      if (existing.fingerprint !== fingerprint) {
        throw new UnprocessableError(
          'idempotency_key_mismatch',
          `Idempotency key ${key} was already used with a different request body`,
        );
      }
      return existing.response;
    }
    try {
      const response = await action();
      this.store.set(key, { fingerprint, response });
      return response;
    } catch (err) {
      this.store.delete(key);
      throw err;
    }
  }
}

interface MenuService {
  // throws or returns undefined if the item isn't on this venue's menu, your call how to handle it
  getItem(venueId: string, itemId: string): Promise<MenuItem | undefined>;
}

export class InMemoryMenuService implements MenuService {
  constructor(private readonly menu: Record<string, MenuItem[]>) {}

  async getItem(venueId: string, itemId: string): Promise<MenuItem | undefined> {
    const items = this.menu[venueId] ?? [];
    return items.find((i) => i.id === itemId);
  }
}

type OrderStatus = 'pending' | 'submitted';

interface Order {
  id: string;
  hostId: string;
  items: { customerId: string; items: MenuItem[] }[];
  status: OrderStatus;
  totalCents: number;
  createdAt: string;
  share_to_join_link?: string;
  venueId: string;
}

export class GroupOrderService {
  constructor(
    private readonly menuService: InMemoryMenuService,
    private readonly idGenerator: IdGenerator = randomId,
    private readonly orders: Map<string, Order> = new Map(),
  ) {}

  async createOrder(venueId: string, itemIds: string[], customerId: string): Promise<Order> {
    const items: MenuItem[] = [];
    const now = new Date();
    for (const itemId of itemIds) {
      const item = await this.menuService.getItem(venueId, itemId);
      if (!item) {
        throw new UnprocessableError(
          'invalid_item',
          `Item ${itemId} is not on the menu for venue ${venueId}`,
        );
      }
      items.push(item);
    }
    const order_id = this.idGenerator();
    const order: Order = {
      id: order_id,
      items: [{ customerId, items }],
      totalCents: items.reduce((sum, i) => sum + i.priceCents, 0),
      share_to_join_link: `https://example.com/orders/${order_id}`,
      createdAt: now.toISOString(),
      status: 'pending' as const,
      hostId: customerId,
      venueId: venueId,
    };
    this.orders.set(order_id, order);
    return order;
  }

  async submitOrder(orderId: string, customerId: string): Promise<void> {
    const order = this.orders.get(orderId);
    if (!order) {
      throw new HttpError(404, 'not_found', `Order ${orderId} not found`);
    }
    if (order.status === 'submitted') {
      throw new ConflictError('order_submitted', `Order ${orderId} has already been submitted`);
    }
    if (order.hostId !== customerId) {
      throw new ForbiddenError(
        'order_not_host',
        `Customer ${customerId} is not the host of order ${orderId}`,
      );
    }
    order.status = 'submitted';
  }

  async getOrder(orderId: string): Promise<Order> {
    const order = this.orders.get(orderId);
    if (!order) {
      throw new HttpError(404, 'not_found', `Order ${orderId} not found`);
    }
    return order;
  }

  async updateItemInOrder(orderId: string, items: string[], customerId: string): Promise<void> {
    const order = this.orders.get(orderId);
    if (!order) {
      throw new HttpError(404, 'not_found', `Order ${orderId} not found`);
    }
    if (order.status === 'submitted') {
      throw new ConflictError('order_submitted', `Order ${orderId} has already been submitted`);
    }
    const menuItems: MenuItem[] = [];
    for (const itemId of items) {
      const item = await this.menuService.getItem(order.venueId, itemId);
      if (!item) {
        throw new UnprocessableError(
          'invalid_item',
          `Item ${itemId} is not on the menu for venue ${order.venueId}`,
        );
      }
      menuItems.push(item);
    }
    const existingCustomerItems = order.items.find((i) => i.customerId === customerId);
    if (existingCustomerItems) {
      existingCustomerItems.items = menuItems;
    } else {
      order.items.push({ customerId, items: menuItems });
    }
    order.totalCents = order.items.reduce(
      (sum, i) => sum + i.items.reduce((s, it) => s + it.priceCents, 0),
      0,
    );
    this.orders.set(orderId, order);
  }
}

export interface Deps {
  menuService?: InMemoryMenuService;
  idGenerator?: IdGenerator;
  orders?: GroupOrderService;
  idempotencyStore?: IdempotencyStore;
}

export function createApp(dep: Deps = {}): Router {
  const {
    menuService = new InMemoryMenuService({
      venue1: [MENU.burger!, MENU.fries!, MENU.shake!],
    }),
    idGenerator = randomId,
    orders = new GroupOrderService(menuService, idGenerator),
    idempotencyStore = new IdempotencyStore(),
  } = dep;

  return new Router()
    .post('/orders', async (req) => {
      const key = req.headers['idempotency-key']?.trim();
      if (!key) throw new ValidationError('Idempotency-Key header is required');

      const body = req.body as { venueId: string; itemIds: string[]; customerId: string };
      if (!body.venueId || !body.itemIds || !body.customerId) {
        throw new ValidationError('venueId, itemIds, and customerId are required');
      }

      return idempotencyStore.execute(key, JSON.stringify(body), async () => {
        const order = await orders.createOrder(body.venueId, body.itemIds, body.customerId);
        return created(order, `/orders/${order.id}`);
      });
    })
    .put('/orders/:id/participants/:customerId/items', async (req) => {
      const { id, customerId } = req.params;
      const { itemIds } = req.body as { itemIds: string[] };
      if (!id || !customerId || !itemIds) {
        throw new ValidationError('id, customerId and itemIds are required');
      }
      await orders.updateItemInOrder(id, itemIds, customerId);
      return noContent();
    })
    .get('/orders/:id', async (req) => {
      if (!req.params.id) throw new ValidationError('Order ID is required');
      const order = await orders.getOrder(req.params.id);
      return ok(order);
    })
    .post('/orders/:id/submit', async (req) => {
      if (!req.params.id) throw new ValidationError('Order ID is required');
      const body = req.body as { customerId: string };
      if (!body.customerId) throw new ValidationError('customerId is required');
      await orders.submitOrder(req.params.id, body.customerId);
      return noContent();
    });
}
