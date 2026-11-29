/**
 * ✅ Reference solution: promo engine
 *
 * Key points
 * - Two registries keyed by type: condition evaluators and discount calculators. A new promo
 *   type or condition means one new entry. The engine never changes (open/closed). TypeScript's
 *   `Extract<Union, { type: K }>` keeps each entry type-safe.
 * - The engine is pure: `apply(promotions, context)`. All I/O (customer history, clock) is loaded
 *   up front into a context object, which makes it trivially unit-testable.
 * - Rejections are data, not exceptions: a bad promo code shouldn't fail checkout.
 * - Money: integer cents; percentages use `Math.round` on the *original* subtotal; total
 *   subtotal discounts are clamped so the subtotal can't go negative.
 * - Stacking policy is isolated in one function (`resolveStacking`). When the follow-up "pick the
 *   best non-stackable" arrives, that's the only thing that changes.
 */
import { Router, ValidationError, ok } from '../../shared/http.ts';
import { systemClock, type Clock } from '../../shared/deps.ts';
import {
  InMemoryCustomerHistory,
  PROMOTIONS,
  type Condition,
  type CustomerHistory,
  type Promotion,
} from './starter.ts';

export { InMemoryCustomerHistory, PROMOTIONS, type Promotion };

export interface PromoContext {
  customerId: string;
  venueId: string;
  subtotalCents: number;
  deliveryFeeCents: number;
  now: Date;
  previousOrders: number;
}

export type RejectionReason =
  | 'unknown_code'
  | 'min_subtotal_not_met'
  | 'not_first_order'
  | 'not_active'
  | 'venue_not_eligible'
  | 'not_stackable';

// ---------------------------------------------------------------------------
// Registries
// ---------------------------------------------------------------------------

type ConditionEvaluators = {
  [K in Condition['type']]: (condition: Extract<Condition, { type: K }>, ctx: PromoContext) => RejectionReason | null;
};

export const conditionEvaluators: ConditionEvaluators = {
  min_subtotal: (c, ctx) => (ctx.subtotalCents >= c.cents ? null : 'min_subtotal_not_met'),
  first_order: (_c, ctx) => (ctx.previousOrders === 0 ? null : 'not_first_order'),
  valid_between: (c, ctx) =>
    new Date(c.from) <= ctx.now && ctx.now < new Date(c.to) ? null : 'not_active',
  venues: (c, ctx) => (c.venueIds.includes(ctx.venueId) ? null : 'venue_not_eligible'),
};

interface DiscountEffect {
  target: 'subtotal' | 'delivery';
  amountCents: number;
}

type DiscountCalculators = {
  [K in Promotion['type']]: (promo: Extract<Promotion, { type: K }>, ctx: PromoContext) => DiscountEffect;
};

export const discountCalculators: DiscountCalculators = {
  percentage: (p, ctx) => {
    const raw = Math.round((ctx.subtotalCents * p.value) / 100);
    return { target: 'subtotal', amountCents: p.maxDiscountCents === undefined ? raw : Math.min(raw, p.maxDiscountCents) };
  },
  fixed: (p) => ({ target: 'subtotal', amountCents: p.value }),
  free_delivery: (_p, ctx) => ({ target: 'delivery', amountCents: ctx.deliveryFeeCents }),
};

// Small helpers so the generic lookups type-check without casts at every call site.
function evaluate(condition: Condition, ctx: PromoContext): RejectionReason | null {
  const evaluator = conditionEvaluators[condition.type] as (c: Condition, ctx: PromoContext) => RejectionReason | null;
  return evaluator(condition, ctx);
}

function calculate(promo: Promotion, ctx: PromoContext): DiscountEffect {
  const calculator = discountCalculators[promo.type] as (p: Promotion, ctx: PromoContext) => DiscountEffect;
  return calculator(promo, ctx);
}

// ---------------------------------------------------------------------------
// Engine (pure)
// ---------------------------------------------------------------------------

export interface QuoteResult {
  subtotalCents: number;
  deliveryFeeCents: number;
  discounts: { code: string; amountCents: number }[];
  rejected: { code: string; reason: RejectionReason }[];
  totalCents: number;
}

/** Policy: a non-stackable promo wins alone (the first one given); everything else is rejected. */
export function resolveStacking(eligible: Promotion[]): { applied: Promotion[]; rejected: Promotion[] } {
  const exclusive = eligible.find((p) => !p.stackable);
  if (!exclusive) return { applied: eligible, rejected: [] };
  return { applied: [exclusive], rejected: eligible.filter((p) => p !== exclusive) };
}

export class PromotionEngine {
  private readonly byCode: Map<string, Promotion>;

  constructor(promotions: Promotion[]) {
    this.byCode = new Map(promotions.map((p) => [p.code.toUpperCase(), p]));
  }

  quote(codes: string[], ctx: PromoContext): QuoteResult {
    const rejected: QuoteResult['rejected'] = [];
    const eligible: Promotion[] = [];

    for (const code of new Set(codes.map((c) => c.trim().toUpperCase()))) {
      const promo = this.byCode.get(code);
      if (!promo) {
        rejected.push({ code, reason: 'unknown_code' });
        continue;
      }
      const failure = promo.conditions.map((c) => evaluate(c, ctx)).find((r) => r !== null);
      if (failure) rejected.push({ code, reason: failure });
      else eligible.push(promo);
    }

    const stacking = resolveStacking(eligible);
    for (const p of stacking.rejected) rejected.push({ code: p.code, reason: 'not_stackable' });

    let subtotalLeft = ctx.subtotalCents;
    let deliveryLeft = ctx.deliveryFeeCents;
    const discounts: QuoteResult['discounts'] = [];

    for (const promo of stacking.applied) {
      const effect = calculate(promo, ctx);
      const amount =
        effect.target === 'subtotal' ? Math.min(effect.amountCents, subtotalLeft) : Math.min(effect.amountCents, deliveryLeft);
      if (effect.target === 'subtotal') subtotalLeft -= amount;
      else deliveryLeft -= amount;
      discounts.push({ code: promo.code, amountCents: amount });
    }

    return {
      subtotalCents: ctx.subtotalCents,
      deliveryFeeCents: ctx.deliveryFeeCents,
      discounts,
      rejected,
      totalCents: subtotalLeft + deliveryLeft,
    };
  }
}

// ---------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------

interface QuoteRequest {
  customerId: string;
  venueId: string;
  subtotalCents: number;
  deliveryFeeCents: number;
  promoCodes: string[];
}

function parseQuoteRequest(body: unknown): QuoteRequest {
  const b = (typeof body === 'object' && body !== null ? body : {}) as Record<string, unknown>;
  const errors: string[] = [];
  const isNonNegInt = (v: unknown) => typeof v === 'number' && Number.isInteger(v) && v >= 0;

  if (typeof b.customerId !== 'string' || !b.customerId) errors.push('customerId is required');
  if (typeof b.venueId !== 'string' || !b.venueId) errors.push('venueId is required');
  if (!isNonNegInt(b.subtotalCents)) errors.push('subtotalCents must be a non-negative integer');
  if (!isNonNegInt(b.deliveryFeeCents)) errors.push('deliveryFeeCents must be a non-negative integer');
  const codes = b.promoCodes ?? [];
  if (!Array.isArray(codes) || codes.some((c) => typeof c !== 'string')) errors.push('promoCodes must be an array of strings');
  else if (codes.length > 10) errors.push('at most 10 promoCodes');

  if (errors.length) throw new ValidationError('Invalid quote request', errors);
  return b as unknown as QuoteRequest;
}

export interface Deps {
  promotions?: Promotion[];
  history?: CustomerHistory;
  clock?: Clock;
}

export function createApp(deps: Deps = {}): Router {
  const engine = new PromotionEngine(deps.promotions ?? PROMOTIONS);
  const history = deps.history ?? new InMemoryCustomerHistory();
  const clock = deps.clock ?? systemClock;

  return new Router().post('/checkout/quote', async (req) => {
    const input = parseQuoteRequest(req.body);
    const ctx: PromoContext = {
      customerId: input.customerId,
      venueId: input.venueId,
      subtotalCents: input.subtotalCents,
      deliveryFeeCents: input.deliveryFeeCents,
      now: clock.now(),
      previousOrders: await history.orderCount(input.customerId),
    };
    return ok(engine.quote(input.promoCodes ?? [], ctx));
  });
}
