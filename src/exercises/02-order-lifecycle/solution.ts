/**
 * ✅ Reference solution: order lifecycle
 *
 * Key points
 * - The state machine is *data* (`TRANSITIONS`), not if/else spread across handlers. To change
 *   a rule you edit one line, and the table doubles as documentation.
 * - The `Order` class guards its own invariants (`transitionTo`). Services orchestrate, entities
 *   enforce.
 * - Idempotency: fingerprint the request body. Same key + same fingerprint → replay the stored
 *   response. Same key + different body → 422. Keep the *in-flight promise* in the store, so
 *   concurrent duplicates wait for the first call instead of racing it.
 * - Optimistic concurrency: the repository's `update(order, expectedVersion)` is a
 *   compare-and-set (in SQL: `UPDATE … WHERE id = ? AND version = ?`). No locks needed.
 * - Time and ids are injected, so tests are deterministic.
 * - Scaling: in-memory maps → DB unique constraint on (customer_id, idempotency_key) plus a
 *   TTL'd response cache (e.g. Redis `SET NX`). Say this out loud.
 */
import {
  ConflictError,
  NotFoundError,
  Router,
  UnprocessableError,
  ValidationError,
  created,
  ok,
  type ApiResponse,
} from '../../shared/http.ts';
import { randomId, systemClock, type Clock, type IdGenerator } from '../../shared/deps.ts';
import {
  InMemoryOrderRepository,
  type Order,
  type OrderItem,
  type OrderRepository,
  type OrderStatus,
} from './starter.ts';

export { InMemoryOrderRepository, type Order, type OrderStatus };

// ---------------------------------------------------------------------------
// State machine
// ---------------------------------------------------------------------------

export const TRANSITIONS: Readonly<Record<OrderStatus, readonly OrderStatus[]>> = {
  placed: ['accepted', 'cancelled'],
  accepted: ['picked_up', 'cancelled'],
  picked_up: ['delivered'],
  delivered: [],
  cancelled: [],
};

const STATUSES = Object.keys(TRANSITIONS) as OrderStatus[];

export function canTransition(from: OrderStatus, to: OrderStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

// ---------------------------------------------------------------------------
// Validation (HTTP edge → typed command)
// ---------------------------------------------------------------------------

export interface CreateOrderCommand {
  venueId: string;
  customerId: string;
  items: OrderItem[];
}

const isNonEmptyString = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';
const isIntAtLeast = (v: unknown, min: number): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= min;

export function parseCreateOrder(body: unknown): CreateOrderCommand {
  const errors: string[] = [];
  const b = (typeof body === 'object' && body !== null ? body : {}) as Record<string, unknown>;

  if (!isNonEmptyString(b.venueId)) errors.push('venueId must be a non-empty string');
  if (!isNonEmptyString(b.customerId)) errors.push('customerId must be a non-empty string');

  const items: OrderItem[] = [];
  if (!Array.isArray(b.items) || b.items.length === 0) {
    errors.push('items must be a non-empty array');
  } else {
    b.items.forEach((raw: unknown, i) => {
      const item = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
      if (!isNonEmptyString(item.itemId)) errors.push(`items[${i}].itemId is required`);
      if (!isIntAtLeast(item.quantity, 1)) errors.push(`items[${i}].quantity must be an integer >= 1`);
      if (!isIntAtLeast(item.unitPriceCents, 0)) {
        errors.push(`items[${i}].unitPriceCents must be an integer >= 0`);
      }
      items.push({
        itemId: item.itemId as string,
        quantity: item.quantity as number,
        unitPriceCents: item.unitPriceCents as number,
      });
    });
  }

  if (errors.length > 0) throw new ValidationError('Invalid order', errors);
  return { venueId: b.venueId as string, customerId: b.customerId as string, items };
}

function parseTransition(body: unknown): { to: OrderStatus; expectedVersion?: number } {
  const b = (typeof body === 'object' && body !== null ? body : {}) as Record<string, unknown>;
  if (typeof b.to !== 'string' || !STATUSES.includes(b.to as OrderStatus)) {
    throw new ValidationError(`to must be one of: ${STATUSES.join(', ')}`);
  }
  if (b.expectedVersion !== undefined && !isIntAtLeast(b.expectedVersion, 1)) {
    throw new ValidationError('expectedVersion must be a positive integer');
  }
  return { to: b.to as OrderStatus, expectedVersion: b.expectedVersion as number | undefined };
}

// ---------------------------------------------------------------------------
// Service
// ---------------------------------------------------------------------------

export class OrderService {
  constructor(
    private readonly repo: OrderRepository,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}

  async create(cmd: CreateOrderCommand): Promise<Order> {
    const now = this.clock.now().toISOString();
    const order: Order = {
      id: this.ids(),
      venueId: cmd.venueId,
      customerId: cmd.customerId,
      items: cmd.items,
      totalCents: cmd.items.reduce((sum, i) => sum + i.quantity * i.unitPriceCents, 0),
      status: 'placed',
      version: 1,
      history: [{ status: 'placed', at: now }],
      createdAt: now,
      updatedAt: now,
    };
    await this.repo.insert(order);
    return order;
  }

  async get(id: string): Promise<Order> {
    const order = await this.repo.get(id);
    if (!order) throw new NotFoundError('Order', id);
    return order;
  }

  async transition(id: string, to: OrderStatus, expectedVersion?: number): Promise<Order> {
    const current = await this.get(id);

    if (expectedVersion !== undefined && expectedVersion !== current.version) {
      throw versionConflict(current.version);
    }
    if (!canTransition(current.status, to)) {
      throw new ConflictError(
        'invalid_transition',
        `Cannot move order from '${current.status}' to '${to}'`,
        { from: current.status, to, allowed: TRANSITIONS[current.status] },
      );
    }

    const now = this.clock.now().toISOString();
    const next: Order = {
      ...current,
      status: to,
      version: current.version + 1,
      history: [...current.history, { status: to, at: now }],
      updatedAt: now,
    };

    // Compare-and-set: protects against a concurrent writer between our read and write.
    const saved = await this.repo.update(next, current.version);
    if (!saved) throw versionConflict((await this.get(id)).version);
    return next;
  }
}

const versionConflict = (currentVersion: number) =>
  new ConflictError('version_conflict', 'Order was modified by someone else', { currentVersion });

// ---------------------------------------------------------------------------
// Idempotency
// ---------------------------------------------------------------------------

interface IdempotencyEntry {
  fingerprint: string;
  response: Promise<ApiResponse>;
}

export class IdempotencyStore {
  private readonly entries = new Map<string, IdempotencyEntry>();

  async execute(
    key: string,
    fingerprint: string,
    action: () => Promise<ApiResponse>,
  ): Promise<ApiResponse> {
    const existing = this.entries.get(key);
    if (existing) {
      if (existing.fingerprint !== fingerprint) {
        throw new UnprocessableError(
          'idempotency_key_reused',
          'This Idempotency-Key was already used with a different request body',
        );
      }
      const response = await existing.response;
      return { ...response, headers: { ...response.headers, 'idempotent-replayed': 'true' } };
    }

    // Store the promise *synchronously*, before any await, so concurrent duplicates find it.
    const response = action();
    this.entries.set(key, { fingerprint, response });
    try {
      return await response;
    } catch (err) {
      this.entries.delete(key); // failed requests may be retried with the same key
      throw err;
    }
  }
}

/** Key-order-independent JSON, so `{a,b}` and `{b,a}` fingerprint the same. */
export function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

// ---------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------

export interface Deps {
  repo?: OrderRepository;
  clock?: Clock;
  ids?: IdGenerator;
}

export function createApp(deps: Deps = {}): Router {
  const { repo = new InMemoryOrderRepository(), clock = systemClock, ids = randomId } = deps;
  const orders = new OrderService(repo, clock, ids);
  const idempotency = new IdempotencyStore();

  return new Router()
    .post('/orders', async (req) => {
      const key = req.headers['idempotency-key']?.trim();
      if (!key) throw new ValidationError('Idempotency-Key header is required');
      const cmd = parseCreateOrder(req.body);
      return idempotency.execute(key, stableStringify(cmd), async () => {
        const order = await orders.create(cmd);
        return created(order, `/orders/${order.id}`);
      });
    })
    .get('/orders/:id', async (req) => ok(await orders.get(req.params.id!)))
    .post('/orders/:id/transitions', async (req) => {
      const { to, expectedVersion } = parseTransition(req.body);
      return ok(await orders.transition(req.params.id!, to, expectedVersion));
    });
}
