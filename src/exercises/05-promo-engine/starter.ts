/**
 * 🚧 INCOMPLETE. Implement the engine + endpoint described in PROMPT.md.
 *
 * Given: promotion definitions (data), a customer order-count lookup, a clock.
 */
import { Router } from '../../shared/http.ts';
import { systemClock, type Clock } from '../../shared/deps.ts';

export type Condition =
  | { type: 'min_subtotal'; cents: number }
  | { type: 'first_order' }
  | { type: 'valid_between'; from: string; to: string }
  | { type: 'venues'; venueIds: string[] };

export type Promotion =
  | { code: string; type: 'percentage'; value: number; maxDiscountCents?: number; stackable: boolean; conditions: Condition[] }
  | { code: string; type: 'fixed'; value: number; stackable: boolean; conditions: Condition[] }
  | { code: string; type: 'free_delivery'; stackable: boolean; conditions: Condition[] };

export const PROMOTIONS: Promotion[] = [
  { code: 'WELCOME10', type: 'percentage', value: 10, maxDiscountCents: 1000, stackable: true, conditions: [{ type: 'first_order' }] },
  { code: 'FREEDELIVERY', type: 'free_delivery', stackable: true, conditions: [{ type: 'min_subtotal', cents: 2000 }] },
  { code: 'FIVER', type: 'fixed', value: 500, stackable: true, conditions: [{ type: 'min_subtotal', cents: 1500 }] },
  {
    code: 'BLACKFRIDAY',
    type: 'percentage',
    value: 30,
    stackable: false,
    conditions: [{ type: 'valid_between', from: '2026-11-27T00:00:00Z', to: '2026-11-28T00:00:00Z' }],
  },
  { code: 'PIZZA2', type: 'fixed', value: 200, stackable: true, conditions: [{ type: 'venues', venueIds: ['v-pizza'] }] },
];

export interface CustomerHistory {
  orderCount(customerId: string): Promise<number>;
}

export class InMemoryCustomerHistory implements CustomerHistory {
  constructor(private readonly counts: Record<string, number> = { c1: 0, c2: 7 }) {}
  async orderCount(customerId: string): Promise<number> {
    return this.counts[customerId] ?? 0;
  }
}

export interface Deps {
  promotions?: Promotion[];
  history?: CustomerHistory;
  clock?: Clock;
}

export function createApp(deps: Deps = {}): Router {
  const { promotions = PROMOTIONS, history = new InMemoryCustomerHistory(), clock = systemClock } = deps;
  void promotions;
  void history;
  void clock;

  return new Router().post('/checkout/quote', () => {
    throw new Error('Not implemented');
  });
}
