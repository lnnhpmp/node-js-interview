/**
 * 💩 LEGACY CODE: refactor me (see PROMPT.md).
 *
 * This file is intentionally bad. Don't use it as a reference for anything except
 * "what to say in code review".
 */
import { Router, ValidationError } from '../../shared/http.ts';

// --- "services" (module-level singletons, hard to replace in tests) -------------------------

export const CATALOG: Record<string, { name: string; priceCents: number }> = {
  burger: { name: 'Cheeseburger', priceCents: 1190 },
  fries: { name: 'Fries', priceCents: 450 },
  shake: { name: 'Milkshake', priceCents: 590 },
};

const stock: any = { burger: 10, fries: 5, shake: 0 };
let orders: any[] = [];

export interface ErrorField {
  field: string;
  message: string;
}

const paymentGateway = {
  async charge(cardToken: string, amount: number) {
    if (cardToken === 'tok_declined') throw new Error('Card declined (gateway code 51)');
    return { id: 'ch_' + Math.random().toString(36).slice(2), amount };
  },
};

const emailer = {
  async send(to: string, text: string) {
    if (to.endsWith('@down.example'))
      throw new Error('SMTP connection refused to mail-1.internal:25');
    void text;
  },
};

const isNonEmptyString = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';

export interface CheckoutDeps {}

export interface CheckoutCmd {}

export function parseCheckout(body: unknown): CheckoutCmd {
  const b = (typeof body === 'object' && body !== null ? body : {}) as Record<string, unknown>;
  const errors: ErrorField[] = [];

  if (!isNonEmptyString(b.customerId)) {
    errors.push({ field: 'customerId', message: 'customerId is required' });
  }
  if (!isNonEmptyString(b.email) || !/^[^@\s]+@[^@\s]+$/.test(b.email as string)) {
    errors.push({ field: 'email', message: 'email is invalid' });
  }
  if (!isNonEmptyString(b.cardToken)) {
    errors.push({ field: 'cardToken', message: 'cardToken is required' });
  }

  if (errors.length) throw new ValidationError('Invalid checkout request', errors);

  return {
    customerId: b.customerId as string,
    email: b.email as string,
    cardToken: b.cardToken as string,
  };
}

export class CheckoutService {
  constructor(private readonly dep: CheckoutDeps) {}
  async checkout(req: CheckoutCmd) {}
}

// --- the handler ----------------------------------------------------------------------------

export function createApp(): Router {
  return new Router().post('/checkout', async (req) => {
    try {
      const b: any = req.body;
      if (!b.items) return { status: 200, body: { ok: false, error: 'no items' } };

      let total = 0;
      for (const i of b.items) {
        total += i.price * i.qty; // price in euros from the client
      }
      total = total * 1.14;

      const charge = await paymentGateway.charge(b.cardToken, total);

      for (const i of b.items) {
        if (stock[i.sku] < i.qty) {
          return { status: 400, body: { error: 'out of stock: ' + i.sku } };
        }
        stock[i.sku] -= i.qty;
      }

      const order = { id: orders.length + 1, ...b, total, chargeId: charge.id };
      orders.push(order);

      await emailer.send(b.email, 'Thanks for your order! Total: ' + total);

      return { status: 200, body: order };
    } catch (e: any) {
      return { status: 500, body: { error: e.message } };
    }
  });
}

/** Test helper the original author added "temporarily". */
export function _reset() {
  orders = [];
  stock.burger = 10;
  stock.fries = 5;
  stock.shake = 0;
}
