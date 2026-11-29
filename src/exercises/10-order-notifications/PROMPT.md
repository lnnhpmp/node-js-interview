# 10 · Order event notifications (Observer, partial failure, at-least-once)

**Timebox: 45 minutes.**

## Context

The order service publishes events (`order.accepted`, `order.picked_up`, `order.delivered`,
`order.cancelled`) to `POST /internal/order-events`. Several things must react:

| Subscriber    | Reacts to                    | Does                                              |
| ------------- | ---------------------------- | ------------------------------------------------- |
| `push`        | all                          | push notification to the customer                |
| `venueTablet` | `order.cancelled` only       | alerts the restaurant tablet                      |
| `analytics`   | all                          | records the event                                 |

More subscribers are coming (SMS, courier app, loyalty points…).

## Requirements

1. Adding a subscriber must not touch the dispatcher (Observer / pub-sub).
2. **Isolation:** one subscriber failing or being slow must not stop the others.
3. **Retries:** a failing subscriber is retried up to 3 attempts with backoff. If it still fails,
   the event goes to a **dead-letter** list (`GET /internal/dead-letters`) with the subscriber name
   and error.
4. **At-least-once upstream:** the same `eventId` can arrive twice. Process it once and return
   `200 { duplicate: true }` for the repeat.
5. **Preferences:** customers who disabled push (`PreferenceStore`) are skipped. That's not a
   failure.
6. Respond `202` with a report: `{ eventId, delivered: [], skipped: [], failed: [] }`.
7. Validate the event: known `type`, ids present, `occurredAt` is an ISO timestamp.

## Clarify before you code

- Should the HTTP response wait for delivery? (Here yes, for testability. In production you'd
  ack immediately and process from a queue.)
- How long do we remember eventIds for dedupe?
- Is ordering important? (`delivered` arriving before `picked_up`?)

## Interviewer follow-ups

1. "We get 2 000 events/s." Move to a queue (SQS/Kafka); a consumer per subscriber; DLQ.
2. "Dedupe across instances." A unique key in the DB or Redis `SET NX EX`.
3. "Events arrive out of order." Version numbers per order; ignore stale events.
4. "Replay the dead letters." Endpoint or job; idempotent subscribers.

## Run

```bash
npm run test:ex -- 10
```
