# 02 · Order lifecycle API (state machine + idempotency)

**Timebox: 45 minutes.**

## Context

Orders move through a fixed lifecycle. Mobile clients are on flaky networks and **retry**
requests, so creating an order twice because of a retry would charge the customer twice.

```
placed ──► accepted ──► picked_up ──► delivered
   │           │
   └───────────┴──► cancelled
```

`delivered` and `cancelled` are terminal.

## Endpoints

| Method | Path                       | Notes                                                    |
| ------ | -------------------------- | -------------------------------------------------------- |
| POST   | `/orders`                  | requires an `Idempotency-Key` header                     |
| GET    | `/orders/:id`              |                                                          |
| POST   | `/orders/:id/transitions`  | body `{ "to": "accepted", "expectedVersion"?: number }`  |

Create body:

```json
{
  "venueId": "v1",
  "customerId": "c1",
  "items": [{ "itemId": "burger", "quantity": 2, "unitPriceCents": 1250 }]
}
```

The response is the order: `id`, `status`, `totalCents`, `version`, `createdAt`, `updatedAt`, and
`history: [{ status, at }]`.

## Requirements

1. Validate the body: at least 1 item, integer `quantity >= 1`, integer `unitPriceCents >= 0`,
   non-empty ids. The server computes `totalCents`. Never trust a client total.
2. **Idempotency:** the same key with the same body returns the *same* response and creates
   no second order. The same key with a *different* body is a client bug, so reject it. A missing
   key → 400.
3. **Transitions:** anything not in the diagram → 409 `invalid_transition`. Record every
   transition in `history`.
4. **Optimistic concurrency:** each change bumps `version`. If `expectedVersion` is given and
   doesn't match → 409 `version_conflict`.
5. Keep the transition rules in **one** place that's easy to read and change.

## Clarify before you code

- Can a `cancelled` order be cancelled again? (Idempotent 200, or 409?)
- How long do idempotency keys live? Are they scoped per customer?
- Who's allowed to make each transition? (Out of scope today, but mention authz.)

## Interviewer follow-ups

1. "Two retries with the same key arrive **at the same time**." Does your store still create
   exactly one order?
2. "We run 6 instances behind a load balancer." What moves out of memory? (Unique constraint
   on `(customer_id, idempotency_key)`, Redis `SET NX`, …)
3. "Cancelling after `picked_up` should be allowed for support agents only."
4. "Emit an `order.status_changed` event on every transition." What if the publish fails
   after the DB write? (Transactional outbox.)

## Run

```bash
npm run serve -- 02
npm run test:ex -- 02
```
