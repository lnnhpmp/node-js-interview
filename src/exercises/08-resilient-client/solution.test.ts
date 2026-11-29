import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import { FakeClock } from '../../shared/deps.ts';
import {
  CircuitBreaker,
  CircuitOpenError,
  ResilientVenueClient,
  ScriptedVenueClient,
  UpstreamUnavailableError,
  VenueNotFoundError,
} from './solution.ts';

describe('08 · resilient client (solution)', () => {
  let upstream: ScriptedVenueClient;
  let clock: FakeClock;
  let sleeps: number[];
  let client: ResilientVenueClient;

  afterEach(() => mock.restoreAll());

  beforeEach(() => {
    mock.method(console, 'warn', () => {});
    upstream = new ScriptedVenueClient();
    clock = new FakeClock();
    sleeps = [];
    client = new ResilientVenueClient(upstream, {
      timeoutMs: 20,
      baseDelayMs: 100,
      clock,
      sleep: async (ms) => void sleeps.push(ms),
      random: () => 1, // no jitter → exact delays
    });
  });

  it('retries retryable errors with exponential backoff', async () => {
    upstream.next('error', 'error', 'ok');
    const { venue, stale } = await client.getVenue('pizza');
    assert.equal(venue.slug, 'pizza');
    assert.equal(stale, false);
    assert.equal(upstream.calls, 3);
    assert.deepEqual(sleeps, [100, 200]);
  });

  it('times out hanging calls, then retries', async () => {
    upstream.next('hang', 'ok');
    const started = Date.now();
    await client.getVenue('pizza');
    assert.equal(upstream.calls, 2);
    assert.ok(Date.now() - started < 500);
  });

  it('does not retry non-retryable errors or not-found', async () => {
    upstream.next('fatal');
    await assert.rejects(client.getVenue('a'), UpstreamUnavailableError);
    assert.equal(upstream.calls, 1);

    upstream.next('not_found');
    await assert.rejects(client.getVenue('b'), VenueNotFoundError);
    assert.equal(upstream.calls, 2);
  });

  it('gives up after maxAttempts', async () => {
    upstream.fallback = 'error';
    await assert.rejects(client.getVenue('pizza'), UpstreamUnavailableError);
    assert.equal(upstream.calls, 3);
  });

  it('serves fresh cache without calling upstream, and stale cache on failure', async () => {
    await client.getVenue('pizza');
    clock.advance(30_000);
    await client.getVenue('pizza');
    assert.equal(upstream.calls, 1);

    upstream.fallback = 'error';
    clock.advance(5 * 60_000);
    assert.deepEqual((await client.getVenue('pizza')).stale, true);

    clock.advance(10 * 60_000);
    await assert.rejects(client.getVenue('pizza'), UpstreamUnavailableError);
  });

  it('opens the circuit after N failed calls, fails fast, then half-opens after cooldown', async () => {
    upstream.fallback = 'error';
    for (let i = 0; i < 5; i++) await assert.rejects(client.getVenue(`v${i}`));
    assert.equal(client.breakerState, 'open');
    const callsWhenOpened = upstream.calls;

    await assert.rejects(client.getVenue('another'), UpstreamUnavailableError);
    assert.equal(upstream.calls, callsWhenOpened, 'no upstream call while open');

    clock.advance(30_000);
    upstream.fallback = 'ok';
    await client.getVenue('another');
    assert.equal(client.breakerState, 'closed');
  });

  it('not-found answers do not trip the breaker', async () => {
    upstream.fallback = 'not_found';
    for (let i = 0; i < 10; i++) await assert.rejects(client.getVenue(`v${i}`), VenueNotFoundError);
    assert.equal(client.breakerState, 'closed');
  });
});

describe('CircuitBreaker', () => {
  it('allows exactly one trial call in half-open', async () => {
    const clock = new FakeClock();
    const breaker = new CircuitBreaker(1, 1000, clock);
    await assert.rejects(breaker.execute(async () => Promise.reject(new Error('x'))));
    clock.advance(1000);

    let release!: () => void;
    const trial = breaker.execute(() => new Promise<void>((r) => (release = r)));
    await assert.rejects(breaker.execute(async () => {}), CircuitOpenError);
    release();
    await trial;
    assert.equal(breaker.currentState, 'closed');
  });

  it('a failed trial re-opens the circuit', async () => {
    const clock = new FakeClock();
    const breaker = new CircuitBreaker(2, 1000, clock);
    const fail = () => breaker.execute(async () => Promise.reject(new Error('x')));
    await assert.rejects(fail());
    await assert.rejects(fail());
    clock.advance(1000);
    await assert.rejects(fail());
    assert.equal(breaker.currentState, 'open');
  });
});
