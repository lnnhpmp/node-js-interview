/**
 * 🚧 INCOMPLETE. Implement the API in PROMPT.md.
 *
 * Given: domain types, a repository interface and an in-memory implementation.
 * You own: validation, the state machine, idempotency, optimistic concurrency.
 */
import { Router, ok, ValidationError } from '../../shared/http.ts';
import { randomId, systemClock, type Clock, type IdGenerator } from '../../shared/deps.ts';
import { Order } from './solution.ts';

export type OrderStatus = 'placed' | 'accepted' | 'picked_up' | 'delivered' | 'cancelled';

export interface OrderItem {
  itemId: string;
  quantity: number;
  unitPriceCents: number;
}

export interface Order {
  id: string;
  venueId: string;
  customerId: string;
  items: OrderItem[];
  totalCents: number;
  status: OrderStatus;
  version: number;
  history: { status: OrderStatus; at: string }[];
  createdAt: string;
  updatedAt: string;
}

export interface OrderRepository {
  get(id: string): Promise<Order | null>;
  insert(order: Order): Promise<void>;
  /** Saves only if the stored version equals `expectedVersion`. Returns false otherwise. */
  update(order: Order, expectedVersion: number): Promise<boolean>;
}

export class InMemoryOrderRepository implements OrderRepository {
  private readonly orders = new Map<string, Order>();

  async get(id: string): Promise<Order | null> {
    const order = this.orders.get(id);
    return order ? structuredClone(order) : null;
  }

  async insert(order: Order): Promise<void> {
    if (this.orders.has(order.id)) throw new Error(`Duplicate order id ${order.id}`);
    this.orders.set(order.id, structuredClone(order));
  }

  async update(order: Order, expectedVersion: number): Promise<boolean> {
    const current = this.orders.get(order.id);
    if (!current || current.version !== expectedVersion) return false;
    this.orders.set(order.id, structuredClone(order));
    return true;
  }

  count(): number {
    return this.orders.size;
  }
}

export interface Deps {
  repo?: OrderRepository;
  clock?: Clock;
  ids?: IdGenerator;
}

export interface CreateOrderInput {
  venueId: string;
  customerId: string;
  items: OrderItem[];
}

export interface ErrorField {
  field: string;
  message: string;
}

const isNonEmptyString = (s: unknown) => typeof s === 'string' && s.trim() !== '';
const isMinInteger = (i: unknown, minValue: number) =>
  typeof i === 'number' && Number.isInteger(i) && i >= minValue;

export function parseCreateOrder(body: unknown) {
  const errors: ErrorField[] = [];
  const b = (typeof body === 'object' && body !== null ? body : {}) as Record<string, unknown>;
  if (!isNonEmptyString(b.venueId)) {
    errors.push({ field: 'venueId', message: 'venueId must be a non empty string' });
  }
  if (!isNonEmptyString(b.customerId)) {
    errors.push({ field: 'customerId', message: 'customerId must be a non empty string' });
  }

  if (!Array.isArray(b.items) || b.items.length === 0) {
    errors.push({ field: 'items', message: 'items must be a non empty array' });
  } else {
    for (const item of b.items) {
      if (!isNonEmptyString(item.itemId)) {
        errors.push({ field: 'itemId', message: 'itemId must be a non empty string' });
      }
      if (!isMinInteger(item.unitPriceCents, 0)) {
        errors.push({
          field: 'unitPriceCents',
          message: `For ${item.itemId} unitPriceCents is not a non negative integer`,
        });
      }
      if (!isMinInteger(item.quantity, 1)) {
        errors.push({
          field: 'quantity',
          message: `For ${item.itemId} quantity must be >= 1 integer`,
        });
      }
    }
  }

  if (errors.length > 0) {
    throw new ValidationError('Invalid order creation', errors);
  }
  return {
    venueId: b.venueId as string,
    customerId: b.customerId as string,
    items: b.items as OrderItem[],
    unitPriceCents: b.unitPriceCents as number,
  };
}

export class OrderService {
  constructor(
    private readonly repo: OrderRepository,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}
  async createOrder(input: CreateOrderInput) {
    const now = this.clock.now().toISOString();
    const newOrder = {
      id: this.ids(),
      venueId: input.venueId,
      customerId: input.customerId,
      items: input.items,
      totalCents: input.items.reduce((acc, cur) => acc + cur.quantity * cur.unitPriceCents, 0),
      status: 'placed',
      version: 1,
      history: [{ status: 'placed', at: now }],
      createdAt: now,
      updatedAt: now,
    };
    await this.repo.insert(newOrder);
    return newOrder;
  }
}

export function createApp(deps: Deps = {}): Router {
  const { repo = new InMemoryOrderRepository(), clock = systemClock, ids = randomId } = deps;
  const order = new OrderService(repo, clock, ids);

  return new Router()
    .post('/orders', async (req) => {
      const b = parseCreateOrder(req.body);
      const newOrder = await order.createOrder(b);
      return ok(newOrder);
    })
    .get('/orders/:id', async (req) => {
      try {
        const order = await repo.get(req.params.id!);
        return ok(order);
      } catch (err) {
        throw new Error('order does not exist');
      }
    })
    .post('/orders/:id/transitions', () => {
      throw new Error('Not implemented');
    });
}
