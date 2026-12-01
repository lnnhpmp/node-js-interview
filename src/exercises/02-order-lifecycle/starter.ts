/**
 * 🚧 INCOMPLETE. Implement the API in PROMPT.md.
 *
 * Given: domain types, a repository interface and an in-memory implementation.
 * You own: validation, the state machine, idempotency, optimistic concurrency.
 */
import {
  Router,
  ok,
  ValidationError,
  ApiResponse,
  UnprocessableError,
  created,
  NotFoundError,
} from '../../shared/http.ts';
import { randomId, systemClock, type Clock, type IdGenerator } from '../../shared/deps.ts';

export type OrderStatus = 'placed' | 'accepted' | 'picked_up' | 'delivered' | 'cancelled';
const TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  placed: ['accepted', 'cancelled'],
  accepted: ['picked_up', 'cancelled'],
  picked_up: ['delivered'],
  delivered: [],
  cancelled: [],
};
const STATUSES = Object.keys(TRANSITIONS) as OrderStatus[];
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

export class IdempotencyStore {
  private readonly store = new Map<
    string,
    { fingerprint: string; response: Promise<ApiResponse> }
  >();

  async execute(
    key: string,
    fingerprint: string,
    action: () => Promise<ApiResponse>,
  ): Promise<ApiResponse> {
    const existing = this.store.get(key);
    // If the key exists, we check if the fingerprint matches. If it does, we return the stored response.
    if (existing) {
      if (existing.fingerprint === fingerprint) {
        const response = await existing.response;
        return { ...response, headers: { ...response.headers, 'idempotency-retry': 'true' } };
      }
      throw new UnprocessableError(
        'idempotency_key_reused',
        `Idempotency key ${key} has already been used with a different request fingerprint`,
      );
    }

    const response = action();
    this.store.set(key, { fingerprint, response });
    try {
      return await response;
    } catch (err) {
      // If the action fails, we remove the entry so that a subsequent request can retry.
      this.store.delete(key);
      throw err;
    }
  }
}

const isNonEmptyString = (s: unknown) => typeof s === 'string' && s.trim() !== '';
const isMinInteger = (i: unknown, minValue: number) =>
  typeof i === 'number' && Number.isInteger(i) && i >= minValue;
const canTransition = (from: OrderStatus, to: OrderStatus): boolean =>
  TRANSITIONS[from].includes(to);

export function parseCreateOrder(body: unknown) {
  const errors: ErrorField[] = [];
  const b = (typeof body === 'object' && body !== null ? body : {}) as Record<string, unknown>;
  if (!isNonEmptyString(b.venueId)) {
    errors.push({
      field: 'venueId',
      message: 'venueId must be a non empty string',
    });
  }
  if (!isNonEmptyString(b.customerId)) {
    errors.push({
      field: 'customerId',
      message: 'customerId must be a non empty string',
    });
  }

  if (!Array.isArray(b.items) || b.items.length === 0) {
    errors.push({ field: 'items', message: 'items must be a non empty array' });
  } else {
    for (const item of b.items) {
      if (!isNonEmptyString(item.itemId)) {
        errors.push({
          field: 'itemId',
          message: 'itemId must be a non empty string',
        });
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

export function parseTransition(body: unknown): { to: OrderStatus; expectedVersion?: number } {
  const b = (typeof body === 'object' && body !== null ? body : {}) as Record<string, unknown>;
  if (typeof b.to !== 'string' || !STATUSES.includes(b.to as OrderStatus)) {
    throw new ValidationError(`to must be one of: ${STATUSES.join(', ')}`);
  }
  if (b.expectedVersion !== undefined && !isMinInteger(b.expectedVersion, 1)) {
    throw new ValidationError('expectedVersion must be a positive integer');
  }

  return { to: b.to as OrderStatus, expectedVersion: b.expectedVersion as number | undefined };
}

export class OrderService {
  constructor(
    private readonly repo: OrderRepository,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}
  async createOrder(input: CreateOrderInput) {
    const now = this.clock.now().toISOString();
    const newOrder: Order = {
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

  async getOrder(id: string) {
    const order = await this.repo.get(id);
    if (!order) {
      throw new NotFoundError('order_not_found', `Order with id ${id} not found`);
    }
    return order;
  }

  async transitionOrder(id: string, to: OrderStatus, expectedVersion?: number) {
    const order = await this.repo.get(id);
    if (!order) {
      throw new NotFoundError('order_not_found', `Order with id ${id} not found`);
    }
    if (expectedVersion !== undefined && order.version !== expectedVersion) {
      throw new UnprocessableError(
        'version_mismatch',
        `Expected version ${expectedVersion} but found ${order.version}`,
      );
    }
    if (!canTransition(order.status, to)) {
      throw new UnprocessableError(
        'invalid_transition',
        `Cannot transition from ${order.status} to ${to}`,
      );
    }
    const now = this.clock.now().toISOString();
    const updatedOrder: Order = {
      ...order,
      status: to,
      version: order.version + 1,
      history: [...order.history, { status: to, at: now }],
      updatedAt: now,
    };
    const success = await this.repo.update(updatedOrder, order.version);
    if (!success) {
      throw new UnprocessableError('update_failed', 'Failed to update order');
    }
    return updatedOrder;
  }
}

export function createApp(deps: Deps = {}): Router {
  const { repo = new InMemoryOrderRepository(), clock = systemClock, ids = randomId } = deps;
  const order = new OrderService(repo, clock, ids);
  const idempotencyStore = new IdempotencyStore();

  return new Router()
    .post('/orders', async (req) => {
      const key = req.headers['idempotency-key']?.trim();
      if (!key) {
        throw new ValidationError('Idempotency-Key is required in header');
      }
      const b = parseCreateOrder(req.body);
      return idempotencyStore.execute(key, JSON.stringify(b), async () => {
        const newOrder = await order.createOrder(b);
        return created(newOrder);
      });
    })
    .get('/orders/:id', async (req) => ok(await order.getOrder(req.params.id!)))
    .post('/orders/:id/transitions', async (req) => {
      const { to, expectedVersion } = parseTransition(req.body);
      return ok(await order.transitionOrder(req.params.id!, to, expectedVersion));
    });
}
