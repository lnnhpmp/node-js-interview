# Node.js + TypeScript API design interview practice

Practice kit for 60-minute live API-coding interviews (e.g. HackerRank CodePair: ~5 min intro,
**45 min coding**, ~10 min questions). The focus is practical API coding, not LeetCode:
**maintainability, readability, testability, scalability and failure handling**, plus
**communication** while you work.

Every exercise is a realistic food-delivery problem with:

| File              | What it is                                                                    |
| ----------------- | ----------------------------------------------------------------------------- |
| `PROMPT.md`       | the task, "clarify before you code" questions, and **interviewer follow-ups** |
| `starter.ts`      | given types/fakes + empty routes: your playground                            |
| `starter.test.ts` | named test cases (`it.todo`) for you to fill in                               |
| `solution.ts`     | reference implementation with **key points** in the header                   |
| `solution.test.ts`| reference tests (all passing). Compare after you try.                         |

No framework, no database: a ~150-line router in `src/shared/http.ts`, Node's built-in test
runner (`node:test` + `node:assert`), and `tsx` to run TypeScript. That's deliberately close to
what you'll have in CodePair.

## Getting started

```bash
npm install
npm test                          # everything (your todos show up as "todo")
npm run test:solutions            # reference tests only
npm run test:ex -- 01             # one exercise: your tests
npm run test:ex -- 01 --solution  # one exercise: reference tests
npm run serve -- 01               # run an exercise on :3000 and curl it
npm run serve -- 01 --solution
npm run typecheck                 # strict TS, noUncheckedIndexedAccess etc.
```

Requires Node ≥ 20.11.

## Exercises

| #  | Exercise                                   | What it trains                                                    |
| -- | ------------------------------------------ | ----------------------------------------------------------------- |
| 00 | [Warm-up: API skeleton](src/exercises/00-warmup-api-skeleton/PROMPT.md) | router + error mapping from memory in ≤ 5 min        |
| 01 | [Delivery order price](src/exercises/01-delivery-fee/PROMPT.md)          | classic take-home: layering, validation, upstream failure |
| 02 | [Order lifecycle](src/exercises/02-order-lifecycle/PROMPT.md)            | state machine, idempotency keys, optimistic concurrency |
| 03 | [Table booking](src/exercises/03-table-booking/PROMPT.md)                | interval overlap, availability, **race conditions**     |
| 04 | [Courier assignment](src/exercises/04-courier-assignment/PROMPT.md)      | Strategy pattern, queueing, state invariants            |
| 05 | [Promo engine](src/exercises/05-promo-engine/PROMPT.md)                  | open/closed rule registries, stacking policy, cents     |
| 06 | [Rate limiter](src/exercises/06-rate-limiter/PROMPT.md)                  | middleware, token bucket, injected clock, 429 headers   |
| 07 | [Menu catalog](src/exercises/07-menu-catalog/PROMPT.md)                  | cursor pagination, filtering, PATCH validation          |
| 08 | [Resilient client](src/exercises/08-resilient-client/PROMPT.md)          | timeout, retry + jitter, circuit breaker, stale cache   |
| 09 | [Refactor checkout](src/exercises/09-refactor-checkout/PROMPT.md)        | code review, side-effect ordering, compensation         |
| 10 | [Order notifications](src/exercises/10-order-notifications/PROMPT.md)    | Observer, partial failure, dedupe, dead letters         |

**Suggested order:** 00 → 01 → 02 → 03 → 09 → 08, then the rest. Repeat 01 the day before.

## How to practise (do this like the real thing)

1. **Set a 45-minute timer.** Read only the top of `PROMPT.md`, not the follow-ups.
2. **First 5 minutes, no code.** Say your clarifying questions out loud, write down
   assumptions as a comment, and sketch the endpoint contract (request, response, errors).
3. **Get a thin happy path end-to-end,** then validation, then errors, then edge cases.
   Working and simple beats ambitious and unfinished.
4. **Test as you go.** Fill in `starter.test.ts`. The guide explicitly mentions "did you
   test and debug your code?"
5. With ~10 minutes left, **read one follow-up** and talk through how you'd change the design.
6. Compare with `solution.ts`, especially the key points in its header.

Best of all, have a friend (or Claude) play the interviewer: they read the follow-ups and
interrupt you with them.

## The 45-minute game plan

| Minutes | Do                                                                                   |
| ------- | ------------------------------------------------------------------------------------ |
| 0–5     | Clarify: inputs, outputs, units (cents! meters!), error cases, scale. Write assumptions. |
| 5–8     | Skeleton: types, interfaces for dependencies, route stubs (exercise 00 drill).       |
| 8–25    | Happy path: domain logic as pure functions/classes, thin handler.                    |
| 25–35   | Validation, error mapping, edge cases. Run it, test it.                              |
| 35–45   | Refactor names, add the missing tests, talk scalability + failure modes.             |

## What good looks like in TypeScript

- **Layering:** `handler (HTTP ↔ types) → service (orchestration) → domain (pure rules)`.
  Repositories and remote clients sit behind **interfaces** and are injected through the
  constructor, so tests swap in fakes.
- **Errors:** one error hierarchy, one place maps errors → HTTP. Domain errors don't know about
  status codes. Unknown errors become a generic 500 and get logged, never leaked.
- **Validation at the edge,** collecting all field errors. Never trust client totals.
- **Inject time, ids and randomness** (`Clock`, `IdGenerator` in `src/shared/deps.ts`).
- **Money in integer cents,** distances in integer meters, times in UTC ISO strings.
- **Name things like the domain:** `quote`, `dispatch`, `transitionTo`, not `process`/`handle2`.
- **Patterns, only where they buy something:** Strategy (pricing/selection rules), State machine
  as a table, Repository, Decorator (retry/caching wrapper), Observer (events).

## Things to say out loud (senior signals)

- "This is in-memory for the interview. In production the idempotency store or the lock becomes
  a DB constraint / Redis, because we run several instances."
- "I'm returning 422 rather than 400 because the request is valid but violates a business rule.
  Either is fine as long as we're consistent and the error code is machine-readable."
- "This remote call needs a timeout. What do we return if it's down? Can we serve stale data?"
- "I'd add a request id + structured logging in middleware, and metrics on error rates."
- "Here's the trade-off I'm making, given 45 minutes…"

## Project structure

```
src/
├── shared/
│   ├── http.ts      # Router, HttpError hierarchy, response helpers
│   ├── server.ts    # node:http adapter (npm run serve)
│   ├── deps.ts      # Clock/FakeClock, IdGenerator, KeyedMutex, Sleep
│   └── geo.ts       # haversine distance
└── exercises/
    └── 01-delivery-fee/
        ├── PROMPT.md
        ├── starter.ts
        ├── starter.test.ts
        ├── solution.ts
        └── solution.test.ts
```

Reset a starter after an attempt with `git checkout -- src/exercises/01-delivery-fee/starter.ts`.
Or copy the folder into `attempts/` (git-ignored) to keep your attempts.
