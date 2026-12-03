# Mock 01: Group order (summary)

## Prompt
Build the backend API for Wolt **group orders**: a host starts an order at a venue and shares it,
friends join and add their own items, and the host submits it to the restaurant. In-memory, no auth.
`MenuService.getItem(venueId, itemId)` exists.

Clarified rules: items belong to a participant (the host sees who ordered what). Participants edit
**their own** items until the host submits. After submit the order is locked. The same person adding
the same item → merge quantities.

## Final API
```
POST /orders                                     host creates (venueId, items)  Idempotency-Key
PUT  /orders/:id/participants/:customerId/items  replace MY items (PUT implicitly joins)
GET  /orders/:id                                 per-participant breakdown + total
POST /orders/:id/submit                          host only → locks the order
Caller identity: X-Customer-Id (placeholder for a verified auth token)
```

## What went wrong
1. **Design took 3 rounds of prompting.** The first draft had the client fetching prices and
   re-sending the final item list, with no join or view endpoint and no venue or host on creation.
2. **Missed an explicit requirement:** host-only submit wasn't implemented until prompted.
3. **Never ran green.** `Promise<>` syntax error, then an import of a non-existent `ForbiddenError`,
   then a mismatched error code in the test. I said "fixed all" when it wasn't.
4. **Wrong status codes:** a non-host got 409 (should be 403), and the status was checked before
   authorization.
5. **Authorization based on body fields:** `customerId` in the body, which anyone can fake. Anyone
   could edit anyone's cart.
6. **Race misdiagnosed:** I said Anna's edit gets *lost*. Actually it gets *applied to an already
   locked order* (status checked → `await` menu → write).

## What went well
Good opening clarifying questions. Took feedback without getting defensive. Clean
service/handler split. Money in cents. Typed errors. Injected id generator. Implemented an
idempotency store.

## Key lessons
- **Walk the user flow out loud first** (create → share → join/edit → view → submit). Each step
  is an endpoint, so none get missed.
- **The server owns facts:** prices, venue, totals, the item list at submit. The client sends intent
  only (`{itemId, quantity}`).
- **PUT = replace my cart**: idempotent by nature, and it covers add, change and remove.
- **Who vs which:** identity comes from authentication (token/header). Path and body say *which*
  resource. Authorization compares the two. Alternative: `/participants/me/items`.
- **Error check order:** 401 (who are you) → 404 (exists?) → 403 (allowed?) → 409 (state conflict)
  → 422 (semantically invalid).
- **Locking vs concurrency:** the lock is a business rule. Enforce it under races by doing all
  `await`s first, then **re-check + mutate with no await in between**. DB:
  `UPDATE … WHERE id=? AND status='open'` (or `AND version=?`); 0 rows → 409.
- **Idempotency:** store key → *in-flight promise*; same key + different body → 422; don't cache
  failures; scope keys per caller.
- **Derive totals on read** instead of storing them, so they can't drift out of sync.
- **Run it before saying it's done.** Have one passing test by minute ~25.

## Files
- `01-submit-group-order.ts` / `.test.ts`: my attempt
- `solution.ts` / `solution.test.ts`: reference solution (15 passing tests)
