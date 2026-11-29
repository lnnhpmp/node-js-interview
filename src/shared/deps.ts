/**
 * Small injectable dependencies. Injecting time, ids and sleep is what makes
 * time-based logic (expiry, rate limits, retries, opening hours) testable.
 */

export interface Clock {
  now(): Date;
}

export const systemClock: Clock = { now: () => new Date() };

/** A clock you can move by hand in tests. */
export class FakeClock implements Clock {
  private current: number;

  constructor(start: Date | string = '2026-01-01T12:00:00.000Z') {
    this.current = new Date(start).getTime();
  }

  now(): Date {
    return new Date(this.current);
  }

  advance(ms: number): void {
    this.current += ms;
  }

  set(date: Date | string): void {
    this.current = new Date(date).getTime();
  }
}

export type IdGenerator = () => string;

export const randomId: IdGenerator = () => crypto.randomUUID();

/** Deterministic ids for tests: `ord_1`, `ord_2`, ... */
export function sequentialIds(prefix: string): IdGenerator {
  let n = 0;
  return () => `${prefix}_${++n}`;
}

export type Sleep = (ms: number) => Promise<void>;

export const realSleep: Sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Serialises async work per key, e.g. "one booking at a time per restaurant".
 * In-process only: with several instances you need a DB transaction / row lock,
 * a unique constraint, or a distributed lock (and say so in the interview).
 */
export class KeyedMutex {
  private readonly tails = new Map<string, Promise<unknown>>();

  async run<T>(key: string, task: () => Promise<T>): Promise<T> {
    const previous = this.tails.get(key) ?? Promise.resolve();
    const current = previous.catch(() => undefined).then(task);
    this.tails.set(key, current);
    try {
      return await current;
    } finally {
      if (this.tails.get(key) === current) this.tails.delete(key);
    }
  }
}
