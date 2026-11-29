/**
 * ✅ Reference solution: order event notifications
 *
 * Key points
 * - Observer: `Subscriber { name, interestedIn(event), handle(event) }`. The dispatcher iterates a
 *   list it doesn't understand. A new subscriber is a new object registered in `createApp`.
 * - Isolation: each subscriber runs in its own promise with its own retry loop, gathered with
 *   `Promise.all` over functions that never reject. One failure can't short-circuit the others.
 * - "Skipped" (opted out) is a deliberate outcome, separate from "failed". Subscribers signal it
 *   by returning `'skipped'`.
 * - Dedupe *before* doing work, and mark the event as seen synchronously, so a concurrent
 *   duplicate also sees it. Use a bounded memory (insertion-ordered Map as a simple LRU).
 * - Dead letters keep enough context to replay: the event, the subscriber name, the last error and
 *   the attempt count.
 */
import { Router, ValidationError, accepted, ok } from '../../shared/http.ts';
import { realSleep, type Sleep } from '../../shared/deps.ts';
import {
  EVENT_TYPES,
  FakeChannel,
  InMemoryPreferences,
  type OrderEvent,
  type OrderEventType,
  type PreferenceStore,
} from './starter.ts';

export { FakeChannel, InMemoryPreferences, type OrderEvent };

// ---------------------------------------------------------------------------
// Observer
// ---------------------------------------------------------------------------

export type HandleResult = 'delivered' | 'skipped';

export interface Subscriber {
  readonly name: string;
  interestedIn(event: OrderEvent): boolean;
  handle(event: OrderEvent): Promise<HandleResult>;
}

export class PushSubscriber implements Subscriber {
  readonly name = 'push';
  constructor(
    private readonly channel: FakeChannel,
    private readonly preferences: PreferenceStore,
  ) {}
  interestedIn(): boolean {
    return true;
  }
  async handle(event: OrderEvent): Promise<HandleResult> {
    if (!(await this.preferences.pushEnabled(event.customerId))) return 'skipped';
    await this.channel.send(event);
    return 'delivered';
  }
}

/** Generic "forward these event types to a channel" subscriber. */
export class ChannelSubscriber implements Subscriber {
  constructor(
    readonly name: string,
    private readonly channel: FakeChannel,
    private readonly types: readonly OrderEventType[] = EVENT_TYPES,
  ) {}
  interestedIn(event: OrderEvent): boolean {
    return this.types.includes(event.type);
  }
  async handle(event: OrderEvent): Promise<HandleResult> {
    await this.channel.send(event);
    return 'delivered';
  }
}

// ---------------------------------------------------------------------------
// Dispatcher
// ---------------------------------------------------------------------------

export interface DeadLetter {
  event: OrderEvent;
  subscriber: string;
  error: string;
  attempts: number;
}

export interface DispatchReport {
  eventId: string;
  delivered: string[];
  skipped: string[];
  failed: string[];
}

export class EventDispatcher {
  private readonly seen = new Map<string, true>();
  readonly deadLetters: DeadLetter[] = [];

  constructor(
    private readonly subscribers: Subscriber[],
    private readonly sleep: Sleep,
    private readonly opts = { maxAttempts: 3, baseDelayMs: 100, dedupeCapacity: 10_000 },
  ) {}

  /** Returns null for a duplicate event. */
  async publish(event: OrderEvent): Promise<DispatchReport | null> {
    if (this.seen.has(event.eventId)) return null;
    this.remember(event.eventId);

    const report: DispatchReport = { eventId: event.eventId, delivered: [], skipped: [], failed: [] };
    const interested = this.subscribers.filter((s) => s.interestedIn(event));
    const outcomes = await Promise.all(interested.map((s) => this.deliver(s, event)));
    interested.forEach((s, i) => report[outcomes[i]!].push(s.name));
    return report;
  }

  private async deliver(subscriber: Subscriber, event: OrderEvent): Promise<keyof Omit<DispatchReport, 'eventId'>> {
    for (let attempt = 1; ; attempt++) {
      try {
        return (await subscriber.handle(event)) === 'skipped' ? 'skipped' : 'delivered';
      } catch (err) {
        if (attempt >= this.opts.maxAttempts) {
          this.deadLetters.push({ event, subscriber: subscriber.name, error: err instanceof Error ? err.message : String(err), attempts: attempt });
          console.warn('[events] dead-lettered', { eventId: event.eventId, subscriber: subscriber.name });
          return 'failed';
        }
        await this.sleep(this.opts.baseDelayMs * 2 ** (attempt - 1));
      }
    }
  }

  private remember(eventId: string): void {
    this.seen.set(eventId, true);
    if (this.seen.size > this.opts.dedupeCapacity) {
      const oldest = this.seen.keys().next().value;
      if (oldest !== undefined) this.seen.delete(oldest);
    }
  }
}

// ---------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------

export function parseEvent(body: unknown): OrderEvent {
  const b = (typeof body === 'object' && body !== null ? body : {}) as Record<string, unknown>;
  const errors: string[] = [];
  for (const k of ['eventId', 'orderId', 'customerId', 'venueId'] as const) {
    if (typeof b[k] !== 'string' || b[k] === '') errors.push(`${k} is required`);
  }
  if (!EVENT_TYPES.includes(b.type as OrderEventType)) errors.push(`type must be one of ${EVENT_TYPES.join(', ')}`);
  if (typeof b.occurredAt !== 'string' || Number.isNaN(Date.parse(b.occurredAt))) errors.push('occurredAt must be an ISO timestamp');
  if (errors.length) throw new ValidationError('Invalid event', errors);
  return b as unknown as OrderEvent;
}

export interface Deps {
  push?: FakeChannel;
  venueTablet?: FakeChannel;
  analytics?: FakeChannel;
  preferences?: PreferenceStore;
  sleep?: Sleep;
}

export function createApp(deps: Deps = {}): Router {
  const dispatcher = new EventDispatcher(
    [
      new PushSubscriber(deps.push ?? new FakeChannel('push'), deps.preferences ?? new InMemoryPreferences()),
      new ChannelSubscriber('venueTablet', deps.venueTablet ?? new FakeChannel('venueTablet'), ['order.cancelled']),
      new ChannelSubscriber('analytics', deps.analytics ?? new FakeChannel('analytics')),
    ],
    deps.sleep ?? realSleep,
  );

  return new Router()
    .post('/internal/order-events', async (req) => {
      const event = parseEvent(req.body);
      const report = await dispatcher.publish(event);
      return report ? accepted(report) : ok({ eventId: event.eventId, duplicate: true });
    })
    .get('/internal/dead-letters', () => ok({ deadLetters: dispatcher.deadLetters }));
}
