/**
 * ✅ Reference solution: group order (mock interview 01)
 *
 * API
 *   POST /orders                                     host creates a group order   (Idempotency-Key)
 *   PUT  /orders/:id/participants/:customerId/items  a participant replaces *their own* items
 *   GET  /orders/:id                                 per-participant breakdown + total
 *   POST /orders/:id/submit                          host only; locks the order
 *
 *   Caller identity comes from `X-Customer-Id` (stand-in for auth). Never trust an id in the
 *   body for authorization decisions.
 *
 * Key points
 * - The flow drives the endpoints: create → share link → join+edit (PUT implicitly joins) →
 *   view → submit.
 * - The server owns prices and venue. Clients send `{ itemId, quantity }` only. venueId is stored
 *   on the order at creation, so it can't be swapped later.
 * - PUT = replace my cart. That's naturally idempotent, so it needs no Idempotency-Key, and it
 *   handles add, change and remove with one endpoint. Same item listed twice → quantities merge.
 * - Authorization before state: a non-host gets 403 and learns nothing about the order's state.
 *   Then 409 for "already submitted" and 422 for "empty order".
 * - Race fix: do all async work (menu lookups) FIRST, then check status and mutate with no
 *   `await` in between. Node is single-threaded, so that check-and-write is atomic in-process.
 *   With a DB: `UPDATE … WHERE id = ? AND status = 'pending'` (or `AND version = ?`); 0 rows → 409.
 * - Totals are derived on read (`toView`), not stored, so they can't drift out of sync.
 * - Idempotency store keeps the in-flight promise, so a concurrent retry waits for the first
 *   call instead of creating a second order.
 * - Out of scope, say it out loud: sending to the restaurant (outbox/event after submit),
 *   price changes between edit and submit (re-price on submit), participant limits, expiry.
 */
import {
  ConflictError,
  HttpError,
  NotFoundError,
  Router,
  UnprocessableError,
  ValidationError,
  created,
  ok,
  type ApiRequest,
  type ApiResponse,
} from '../../shared/http.ts';
import { randomId, systemClock, type Clock, type IdGenerator } from '../../shared/deps.ts';

// ---------------------------------------------------------------------------
// Errors & external dependencies
// ---------------------------------------------------------------------------

export class ForbiddenError extends HttpError {
  constructor(code: string, message: string) {
    super(403, code, message);
  }
}

export interface MenuItem {
  id: string;
  name: string;
  priceCents: number;
}

export interface MenuService {
  getItem(venueId: string, itemId: string): Promise<MenuItem | undefined>;
}

export class InMemoryMenuService implements MenuService {
  constructor(private readonly menus: Record<string, MenuItem[]>) {}

  async getItem(venueId: string, itemId: string): Promise<MenuItem | undefined> {
    return this.menus[venueId]?.find((i) => i.id === itemId);
  }
}

// ---------------------------------------------------------------------------
// Domain
// ---------------------------------------------------------------------------

export interface ItemRequest {
  itemId: string;
  quantity: number;
}

interface OrderLine {
  itemId: string;
  name: string;
  unitPriceCents: number;
  quantity: number;
}

type GroupOrderStatus = 'open' | 'submitted';

interface GroupOrder {
  id: string;
  venueId: string;
  hostId: string;
  status: GroupOrderStatus;
  /** customerId → that participant's cart. Insertion order = join order. */
  carts: Map<string, OrderLine[]>;
  createdAt: string;
  submittedAt?: string;
}

export interface GroupOrderView {
  id: string;
  venueId: string;
  hostId: string;
  status: GroupOrderStatus;
  shareUrl: string;
  participants: { customerId: string; items: OrderLine[]; subtotalCents: number }[];
  totalCents: number;
  createdAt: string;
  submittedAt?: string;
}

const lineTotal = (l: OrderLine) => l.unitPriceCents * l.quantity;

function toView(o: GroupOrder): GroupOrderView {
  const participants = [...o.carts].map(([customerId, items]) => ({
    customerId,
    items,
    subtotalCents: items.reduce((s, l) => s + lineTotal(l), 0),
  }));
  return {
    id: o.id,
    venueId: o.venueId,
    hostId: o.hostId,
    status: o.status,
    shareUrl: `https://wolt.example/group/${o.id}`,
    participants,
    totalCents: participants.reduce((s, p) => s + p.subtotalCents, 0),
    createdAt: o.createdAt,
    ...(o.submittedAt ? { submittedAt: o.submittedAt } : {}),
  };
}

// ---------------------------------------------------------------------------
// Service: orchestration + business rules. No HTTP parsing in here.
// ---------------------------------------------------------------------------

export class GroupOrderService {
  private readonly orders = new Map<string, GroupOrder>();

  constructor(
    private readonly menu: MenuService,
    private readonly ids: IdGenerator = randomId,
    private readonly clock: Clock = systemClock,
  ) {}

  async create(hostId: string, venueId: string, items: ItemRequest[]): Promise<GroupOrderView> {
    const lines = await this.resolveLines(venueId, items);
    const order: GroupOrder = {
      id: this.ids(),
      venueId,
      hostId,
      status: 'open',
      carts: new Map([[hostId, lines]]),
      createdAt: this.clock.now().toISOString(),
    };
    this.orders.set(order.id, order);
    return toView(order);
  }

  async setItems(
    orderId: string,
    customerId: string,
    items: ItemRequest[],
  ): Promise<GroupOrderView> {
    const before = this.find(orderId);
    this.assertOpen(before); // fail fast before doing remote calls

    const lines = await this.resolveLines(before.venueId, items);

    // ⚠️ We awaited above, so the order may have been submitted meanwhile.
    // Re-read, re-check and mutate with no await in between: atomic in Node.
    const order = this.find(orderId);
    this.assertOpen(order);
    order.carts.set(customerId, lines);
    return toView(order);
  }

  get(orderId: string): GroupOrderView {
    return toView(this.find(orderId));
  }

  submit(orderId: string, callerId: string): GroupOrderView {
    const order = this.find(orderId);
    if (order.hostId !== callerId) {
      throw new ForbiddenError('not_host', 'Only the host can submit the group order');
    }
    this.assertOpen(order);
    if (toView(order).totalCents === 0) {
      throw new UnprocessableError('empty_order', 'Cannot submit an empty group order');
    }
    order.status = 'submitted';
    order.submittedAt = this.clock.now().toISOString();
    // Real system: publish GroupOrderSubmitted (outbox) → restaurant integration.
    return toView(order);
  }

  private find(orderId: string): GroupOrder {
    const order = this.orders.get(orderId);
    if (!order) throw new NotFoundError('Group order', orderId);
    return order;
  }

  private assertOpen(order: GroupOrder): void {
    if (order.status !== 'open') {
      throw new ConflictError('order_locked', `Group order ${order.id} is already submitted`);
    }
  }

  /** Validates every item against the venue menu and merges duplicates. All-or-nothing. */
  private async resolveLines(venueId: string, items: ItemRequest[]): Promise<OrderLine[]> {
    const merged = new Map<string, number>();
    for (const { itemId, quantity } of items) {
      merged.set(itemId, (merged.get(itemId) ?? 0) + quantity);
    }
    const lines: OrderLine[] = [];
    const unknown: string[] = [];
    for (const [itemId, quantity] of merged) {
      const item = await this.menu.getItem(venueId, itemId);
      if (!item) unknown.push(itemId);
      else lines.push({ itemId, name: item.name, unitPriceCents: item.priceCents, quantity });
    }
    if (unknown.length > 0) {
      throw new UnprocessableError('unknown_items', `Items not on venue ${venueId}'s menu`, {
        itemIds: unknown,
      });
    }
    return lines;
  }
}

// ---------------------------------------------------------------------------
// Idempotency (POST /orders)
// ---------------------------------------------------------------------------

export class IdempotencyStore {
  private readonly entries = new Map<
    string,
    { fingerprint: string; result: Promise<ApiResponse> }
  >();

  run(key: string, fingerprint: string, action: () => Promise<ApiResponse>): Promise<ApiResponse> {
    const existing = this.entries.get(key);
    if (existing) {
      if (existing.fingerprint !== fingerprint) {
        throw new UnprocessableError(
          'idempotency_key_reused',
          'Key was used with a different request',
        );
      }
      return existing.result; // replay, or wait for the in-flight first call
    }
    const result = action();
    this.entries.set(key, { fingerprint, result });
    // Don't cache failures: the client may retry with the same key after fixing the cause.
    result.catch(() => this.entries.delete(key));
    return result;
  }
}

// ---------------------------------------------------------------------------
// HTTP edge: parse/validate input → call service → shape response
// ---------------------------------------------------------------------------

const MAX_QUANTITY = 50;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function requireCaller(req: ApiRequest): string {
  const id = req.headers['x-customer-id']?.trim();
  if (!id) throw new HttpError(401, 'unauthenticated', 'X-Customer-Id header is required');
  return id;
}

function parseItems(raw: unknown, { allowEmpty }: { allowEmpty: boolean }): ItemRequest[] {
  if (!Array.isArray(raw)) throw new ValidationError('items must be an array');
  if (!allowEmpty && raw.length === 0) throw new ValidationError('items must not be empty');
  return raw.map((it, i) => {
    if (!isRecord(it) || typeof it.itemId !== 'string' || it.itemId === '') {
      throw new ValidationError(`items[${i}].itemId must be a non-empty string`);
    }
    const q = it.quantity;
    if (typeof q !== 'number' || !Number.isInteger(q) || q < 1 || q > MAX_QUANTITY) {
      throw new ValidationError(`items[${i}].quantity must be an integer 1..${MAX_QUANTITY}`);
    }
    return { itemId: it.itemId, quantity: q };
  });
}

export interface Deps {
  menu?: MenuService;
  ids?: IdGenerator;
  clock?: Clock;
}

export const DEMO_MENU = new InMemoryMenuService({
  venue1: [
    { id: 'burger', name: 'Cheeseburger', priceCents: 1190 },
    { id: 'fries', name: 'Fries', priceCents: 450 },
    { id: 'shake', name: 'Milkshake', priceCents: 590 },
  ],
});

export function createApp(deps: Deps = {}): Router {
  const service = new GroupOrderService(deps.menu ?? DEMO_MENU, deps.ids, deps.clock);
  const idempotency = new IdempotencyStore();

  return new Router()
    .post('/orders', async (req) => {
      const hostId = requireCaller(req);
      const key = req.headers['idempotency-key']?.trim();
      if (!key) throw new ValidationError('Idempotency-Key header is required');
      if (!isRecord(req.body)) throw new ValidationError('Body must be a JSON object');
      const { venueId } = req.body;
      if (typeof venueId !== 'string' || venueId === '') {
        throw new ValidationError('venueId is required');
      }
      const items = parseItems(req.body.items ?? [], { allowEmpty: true });

      // Scope the key per caller so two users can't collide on the same key.
      return idempotency.run(`${hostId}:${key}`, JSON.stringify({ venueId, items }), async () => {
        const view = await service.create(hostId, venueId, items);
        return created(view, `/orders/${view.id}`);
      });
    })
    .put('/orders/:id/participants/:customerId/items', async (req) => {
      const caller = requireCaller(req);
      if (caller !== req.params.customerId) {
        throw new ForbiddenError('not_your_cart', 'You can only edit your own items');
      }
      if (!isRecord(req.body)) throw new ValidationError('Body must be a JSON object');
      const items = parseItems(req.body.items, { allowEmpty: true }); // [] = remove all my items
      return ok(await service.setItems(req.params.id!, caller, items));
    })
    .get('/orders/:id', async (req) => ok(service.get(req.params.id!)))
    .post('/orders/:id/submit', async (req) => {
      const caller = requireCaller(req);
      return ok(service.submit(req.params.id!, caller));
    });
}
