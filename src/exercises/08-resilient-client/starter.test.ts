import { describe, it } from 'node:test';
// import assert from 'node:assert/strict';
// import { FakeClock } from '../../shared/deps.ts';
// import { ResilientVenueClient, ScriptedVenueClient } from './starter.ts';
//
// Tip: inject `sleep: async (ms) => void sleeps.push(ms)` and `random: () => 1`
// so backoff is instant and exact.

describe('08 · resilient client', () => {
  it.todo('retries 503s with exponential backoff (assert the sleep durations)');
  it.todo('a hanging call times out (and is aborted), then the retry succeeds');
  it.todo('non-retryable errors and not-found are not retried');
  it.todo('gives up after maxAttempts with UpstreamUnavailableError');
  it.todo('fresh cache skips upstream; stale cache is served (stale: true) when upstream fails');
  it.todo('stale entries older than maxStaleMs are not served');
  it.todo('circuit opens after N failed calls and fails fast without calling upstream');
  it.todo('after cooldown one trial call is allowed; success closes the circuit');
  it.todo('not-found does not count as a breaker failure');
});
