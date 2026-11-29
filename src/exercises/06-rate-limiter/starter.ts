/**
 * 🚧 INCOMPLETE. Implement `rateLimit` (a Middleware) and wire it into createApp.
 */
import { Router, ok, type ApiRequest, type Middleware } from '../../shared/http.ts';
import { systemClock, type Clock } from '../../shared/deps.ts';

export interface RateLimitOptions {
  capacity: number;
  refillPerSecond: number;
  clock?: Clock;
  keyOf?: (req: ApiRequest) => string;
  /** Requests for which this returns true are never limited */
  skip?: (req: ApiRequest) => boolean;
}

export function rateLimit(options: RateLimitOptions): Middleware {
  void options;
  return async (_req, next) => next(); // TODO
}

export interface Deps {
  clock?: Clock;
  capacity?: number;
  refillPerSecond?: number;
}

export function createApp(deps: Deps = {}): Router {
  const { clock = systemClock, capacity = 5, refillPerSecond = 1 } = deps;
  void clock;
  void capacity;
  void refillPerSecond;

  return new Router()
    .get('/health', () => ok({ status: 'ok' }))
    .get('/venues', () => ok({ venues: [{ slug: 'pizza-place' }, { slug: 'sushi-bar' }] }));
}
