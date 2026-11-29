# 06 · Rate-limiting middleware (token bucket)

**Timebox: 30–45 minutes.**

## Context

A partner integration is hammering `GET /venues`. Add rate limiting as **middleware**, so it
can wrap any route without touching handlers.

## Requirements

1. Token bucket per client: `capacity` tokens, refilled continuously at `refillPerSecond`.
   Each request costs 1 token.
2. Identify the client by the `x-api-key` header. With no key, fall back to `x-forwarded-for`, then
   `"anonymous"`. Make the key function configurable.
3. On success, add `x-ratelimit-limit` and `x-ratelimit-remaining` headers.
4. When over the limit → `429` with code `rate_limited` and a `retry-after` header (whole
   seconds, rounded **up**). Handlers must not run.
5. Time must be **injected** (`Clock`). Tests shouldn't `sleep`.
6. Buckets for idle clients must not leak memory forever.

The starter has a router with `GET /venues` and `GET /health`. `/health` must never be limited.

## Clarify before you code

- Is a burst OK (bucket) or do we want a smooth rate (leaky bucket / sliding window)?
- Per instance or global? (Per instance today, so the effective limit is N × capacity.)
- Should 4xx/5xx responses consume tokens?

## Interviewer follow-ups

1. "We run 8 instances." Move state to Redis: an atomic Lua script or `INCR` + `EXPIRE` for
   fixed windows. What are the failure modes if Redis is down? (Fail open vs fail closed.)
2. "Premium partners get 10× the limit." Where does the config come from?
3. "Different limits per route." How does your middleware API change?
4. Compare token bucket vs fixed window vs sliding window log: trade-offs?

## Run

```bash
npm run serve -- 06   # for i in $(seq 1 8); do curl -si localhost:3000/venues -H 'x-api-key: k' | head -1; done
npm run test:ex -- 06
```
