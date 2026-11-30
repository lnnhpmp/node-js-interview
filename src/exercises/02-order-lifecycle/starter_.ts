/**
 * 🚧 INCOMPLETE. Implement the API in PROMPT.md.
 *
 * Given: domain types, a repository interface and an in-memory implementation.
 * You own: validation, the state machine, idempotency, optimistic concurrency.
 */
import { Router } from '../../shared/http.ts';
import { randomId, systemClock, type Clock, type IdGenerator } from '../../shared/deps.ts';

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

export function createApp(deps: Deps = {}): Router {
  const { repo = new InMemoryOrderRepository(), clock = systemClock, ids = randomId } = deps;
  void repo;
  void clock;
  void ids;

  return new Router()
    .post('/orders', () => {
      throw new Error('Not implemented');
    })
    .get('/orders/:id', () => {
      throw new Error('Not implemented');
    })
    .post('/orders/:id/transitions', () => {
      throw new Error('Not implemented');
    });
}
