/**
 * 🚧 INCOMPLETE. Implement the dispatcher + endpoints (see PROMPT.md).
 *
 * Given: event types, fake channels you can make fail, a preference store.
 */
import { Router } from '../../shared/http.ts';
import { realSleep, type Sleep } from '../../shared/deps.ts';

export const EVENT_TYPES = ['order.accepted', 'order.picked_up', 'order.delivered', 'order.cancelled'] as const;
export type OrderEventType = (typeof EVENT_TYPES)[number];

export interface OrderEvent {
  eventId: string;
  type: OrderEventType;
  orderId: string;
  customerId: string;
  venueId: string;
  occurredAt: string;
}

/** A fake outbound channel. `failNext(n)` makes the next n sends throw. */
export class FakeChannel {
  readonly sent: OrderEvent[] = [];
  private failures = 0;

  constructor(readonly name: string) {}

  failNext(n: number): this {
    this.failures = n;
    return this;
  }

  async send(event: OrderEvent): Promise<void> {
    if (this.failures > 0) {
      this.failures--;
      throw new Error(`${this.name} unavailable`);
    }
    this.sent.push(event);
  }
}

export interface PreferenceStore {
  pushEnabled(customerId: string): Promise<boolean>;
}

export class InMemoryPreferences implements PreferenceStore {
  constructor(private readonly optedOut: Set<string> = new Set()) {}
  async pushEnabled(customerId: string): Promise<boolean> {
    return !this.optedOut.has(customerId);
  }
}

export interface Deps {
  push?: FakeChannel;
  venueTablet?: FakeChannel;
  analytics?: FakeChannel;
  preferences?: PreferenceStore;
  sleep?: Sleep;
}

export function createApp(deps: Deps = {}): Router {
  const {
    push = new FakeChannel('push'),
    venueTablet = new FakeChannel('venueTablet'),
    analytics = new FakeChannel('analytics'),
    preferences = new InMemoryPreferences(),
    sleep = realSleep,
  } = deps;
  void push;
  void venueTablet;
  void analytics;
  void preferences;
  void sleep;

  return new Router()
    .post('/internal/order-events', () => {
      throw new Error('Not implemented');
    })
    .get('/internal/dead-letters', () => {
      throw new Error('Not implemented');
    });
}
