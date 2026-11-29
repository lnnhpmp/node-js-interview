# 08 · Resilient upstream client (timeouts, retries, circuit breaker, stale cache)

**Timebox: 45 minutes.** The guide explicitly lists **failure handling**. This is that exercise.

## Context

Pricing (exercise 01) depends on the Venue service. On a busy Friday it sometimes hangs, sometimes
returns 503, and once fell over completely for 4 minutes, which took checkout down with it.

Write `ResilientVenueClient`, a **decorator** that implements the same `VenueClient` interface
and wraps the real one.

## Requirements

1. **Timeout** each attempt (`timeoutMs`, default 300). Abort the underlying call via
   `AbortSignal` so it doesn't keep running.
2. **Retry** retryable failures (timeouts, `UpstreamError` with `retryable: true`) up to
   `maxAttempts` (default 3) with exponential backoff (`baseDelayMs * 2^n`) and jitter.
   **Don't** retry non-retryable errors (e.g. 404 `VenueNotFoundError`).
3. **Circuit breaker:** after `failureThreshold` (default 5) consecutive failed *calls* the circuit
   opens. While it's open, fail fast without calling upstream. After `cooldownMs` (default 30 s),
   allow **one** trial call (half-open). Success closes the circuit, failure re-opens it.
   Not-found answers are healthy responses: they don't count as failures.
4. **Cache:** serve from cache if the entry is younger than `freshMs` (60 s). If upstream fails,
   serve a **stale** entry up to `maxStaleMs` (10 min) old, marked `stale: true`, instead of failing.
5. Otherwise throw `UpstreamUnavailableError`, which the HTTP layer maps to 503.
6. Clock, sleep and randomness are injected. Tests must run in milliseconds.

The return type is `{ venue, stale }`.

## Clarify before you code

- Is the operation idempotent? (A GET is. Never blindly retry a non-idempotent POST.)
- Is the retry budget bounded so we don't amplify an outage? Total time budget?
- Which errors count against the breaker?

## Interviewer follow-ups

1. "Ten thousand requests for the same venue arrive while the cache is cold." Add request
   coalescing (single-flight): one upstream call, everyone awaits it.
2. "The breaker is per process. Is that OK?" (Usually yes. Each instance protects itself.)
3. "What do you put on a dashboard?" (Breaker state changes, retry counts, stale-serve rate, p99.)
4. Why jitter? (Thundering herd: synchronized retries.)

## Run

```bash
npm run test:ex -- 08
```
