/**
 * ✅ Reference solution: refactored checkout
 *
 * Problems in the legacy handler (say these out loud before touching code)
 *  1. Trusts client prices, so anyone can buy a burger for €0.01. Price from the server catalog.
 *  2. Float euros and a magic `* 1.14`, which gives 27.360000000000003. Use integer cents, and
 *     name the VAT rule if there is one (here: catalog prices include VAT).
 *  3. Charges *before* checking stock, then returns "out of stock" without a refund.
 *  4. Partially decrements stock in the loop before failing on a later item. Reserve all-or-nothing.
 *  5. An email failure after charging → 500, so the client retries and gets double charged. Notify
 *     best-effort (or via an outbox), never fail the order on it.
 *  6. No idempotency key on the charge, so retries double charge.
 *  7. Leaks internals: `e.message` in 500s ("SMTP … mail-1.internal"), gateway codes.
 *  8. Echoes the request body into the order, so `cardToken` is stored and returned. A PCI issue.
 *  9. `200 { ok: false }` for errors, and 200 instead of 201 on create.
 * 10. No validation: missing qty/sku, negative qty, unknown sku → NaN totals.
 * 11. `orders.length + 1` ids collide under concurrency or after deletes.
 * 12. Module-level singletons, so nothing can be tested without `_reset()` hacks.
 *
 * Side-effect order: validate → price → reserve stock → charge → save → notify.
 *  - Charge failure → release the reservation (compensation).
 *  - Save failure after a charge → refund (compensation) and alert. In production: an outbox or
 *    saga so the refund itself is retried.
 *  - Notify failure → log it and let a retry/outbox handle it. The order still succeeds.
 */
import { HttpError, Router, UnprocessableError, ValidationError, ConflictError, created } from '../../shared/http.ts';
import { randomId, type IdGenerator } from '../../shared/deps.ts';
import { CATALOG } from './starter.ts';

export { CATALOG };

// ---------------------------------------------------------------------------
// Ports (interfaces) and in-memory adapters
// ---------------------------------------------------------------------------

export interface CatalogItem {
  name: string;
  priceCents: number;
}

export interface Catalog {
  find(sku: string): CatalogItem | undefined;
}

export interface Inventory {
  /** All-or-nothing. Returns the skus that are short, or [] on success. */
  reserve(lines: OrderLine[]): Promise<string[]>;
  release(lines: OrderLine[]): Promise<void>;
}

export class PaymentDeclinedError extends Error {}

export interface PaymentGateway {
  charge(req: { amountCents: number; cardToken: string; idempotencyKey: string }): Promise<{ chargeId: string }>;
  refund(chargeId: string): Promise<void>;
}

export interface OrderRepository {
  save(order: Order): Promise<void>;
}

export interface Notifier {
  orderConfirmed(email: string, order: Order): Promise<void>;
}

export class InMemoryInventory implements Inventory {
  constructor(readonly stock: Record<string, number> = { burger: 10, fries: 5, shake: 0 }) {}

  async reserve(lines: OrderLine[]): Promise<string[]> {
    const short = lines.filter((l) => (this.stock[l.sku] ?? 0) < l.quantity).map((l) => l.sku);
    if (short.length) return short;
    for (const l of lines) this.stock[l.sku] = (this.stock[l.sku] ?? 0) - l.quantity;
    return [];
  }

  async release(lines: OrderLine[]): Promise<void> {
    for (const l of lines) this.stock[l.sku] = (this.stock[l.sku] ?? 0) + l.quantity;
  }
}

// ---------------------------------------------------------------------------
// Domain
// ---------------------------------------------------------------------------

export interface OrderLine {
  sku: string;
  quantity: number;
}

export interface PricedLine extends OrderLine {
  name: string;
  unitPriceCents: number;
  lineTotalCents: number;
}

export interface Order {
  id: string;
  customerId: string;
  lines: PricedLine[];
  totalCents: number;
  chargeId: string;
  status: 'confirmed';
}

export interface CheckoutCommand {
  customerId: string;
  email: string;
  cardToken: string;
  lines: OrderLine[];
}

export function priceLines(lines: OrderLine[], catalog: Catalog): PricedLine[] {
  const unknown = lines.filter((l) => !catalog.find(l.sku)).map((l) => l.sku);
  if (unknown.length) throw new UnprocessableError('unknown_item', 'Some items do not exist', { skus: unknown });
  return lines.map((l) => {
    const item = catalog.find(l.sku)!;
    return { ...l, name: item.name, unitPriceCents: item.priceCents, lineTotalCents: item.priceCents * l.quantity };
  });
}

// ---------------------------------------------------------------------------
// Service
// ---------------------------------------------------------------------------

export interface CheckoutDeps {
  catalog: Catalog;
  inventory: Inventory;
  payments: PaymentGateway;
  orders: OrderRepository;
  notifier: Notifier;
  ids: IdGenerator;
  logger?: Pick<Console, 'error' | 'warn'>;
}

export class CheckoutService {
  constructor(private readonly d: CheckoutDeps) {}

  async checkout(cmd: CheckoutCommand): Promise<Order> {
    const log = this.d.logger ?? console;
    const lines = priceLines(cmd.lines, this.d.catalog);
    const totalCents = lines.reduce((sum, l) => sum + l.lineTotalCents, 0);
    const orderId = this.d.ids();

    const short = await this.d.inventory.reserve(cmd.lines);
    if (short.length) throw new ConflictError('out_of_stock', 'Some items are out of stock', { skus: short });

    let chargeId: string;
    try {
      ({ chargeId } = await this.d.payments.charge({ amountCents: totalCents, cardToken: cmd.cardToken, idempotencyKey: orderId }));
    } catch (err) {
      await this.d.inventory.release(cmd.lines);
      if (err instanceof PaymentDeclinedError) throw new HttpError(402, 'payment_declined', 'The payment was declined');
      log.error('[checkout] payment gateway error', { orderId, err });
      throw new HttpError(502, 'payment_unavailable', 'Payment could not be processed, please try again');
    }

    const order: Order = { id: orderId, customerId: cmd.customerId, lines, totalCents, chargeId, status: 'confirmed' };
    try {
      await this.d.orders.save(order);
    } catch (err) {
      log.error('[checkout] save failed after charge; refunding', { orderId, chargeId, err });
      await this.d.payments.refund(chargeId).catch((refundErr) => log.error('[checkout] REFUND FAILED', { chargeId, refundErr }));
      await this.d.inventory.release(cmd.lines);
      throw err; // → generic 500
    }

    // Best effort: the order exists and is paid. A missing email must not turn it into an error.
    this.d.notifier.orderConfirmed(cmd.email, order).catch((err) => log.warn('[checkout] confirmation email failed', { orderId, err }));

    return order;
  }
}

// ---------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------

export function parseCheckout(body: unknown): CheckoutCommand {
  const b = (typeof body === 'object' && body !== null ? body : {}) as Record<string, unknown>;
  const errors: string[] = [];
  const str = (k: string) => typeof b[k] === 'string' && (b[k] as string).trim() !== '';

  if (!str('customerId')) errors.push('customerId is required');
  if (!str('email') || !/^[^@\s]+@[^@\s]+$/.test(b.email as string)) errors.push('email is invalid');
  if (!str('cardToken')) errors.push('cardToken is required');

  const lines: OrderLine[] = [];
  if (!Array.isArray(b.items) || b.items.length === 0) errors.push('items must be a non-empty array');
  else {
    const merged = new Map<string, number>();
    b.items.forEach((raw: unknown, i) => {
      const it = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
      const qty = it.quantity;
      if (typeof it.sku !== 'string' || !it.sku) errors.push(`items[${i}].sku is required`);
      else if (typeof qty !== 'number' || !Number.isInteger(qty) || qty < 1 || qty > 50) {
        errors.push(`items[${i}].quantity must be an integer 1..50`);
      } else merged.set(it.sku, (merged.get(it.sku) ?? 0) + qty);
    });
    for (const [sku, quantity] of merged) lines.push({ sku, quantity });
  }

  if (errors.length) throw new ValidationError('Invalid checkout request', errors);
  return { customerId: b.customerId as string, email: b.email as string, cardToken: b.cardToken as string, lines };
}

/** Response DTO: never echo request data like the card token. */
const toResponse = (o: Order) => ({ id: o.id, status: o.status, totalCents: o.totalCents, lines: o.lines });

export function createApp(deps: Partial<CheckoutDeps> = {}): Router {
  const service = new CheckoutService({
    catalog: { find: (sku) => CATALOG[sku] },
    inventory: new InMemoryInventory(),
    payments: {
      async charge({ cardToken }) {
        if (cardToken === 'tok_declined') throw new PaymentDeclinedError();
        return { chargeId: `ch_${randomId()}` };
      },
      async refund() {},
    },
    orders: { save: async () => {} },
    notifier: { orderConfirmed: async () => {} },
    ids: randomId,
    ...deps,
  });

  return new Router().post('/checkout', async (req) => {
    const order = await service.checkout(parseCheckout(req.body));
    return created(toResponse(order), `/orders/${order.id}`);
  });
}
