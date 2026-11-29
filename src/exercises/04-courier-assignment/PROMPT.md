# 04 · Courier assignment (Strategy pattern + queue)

**Timebox: 45 minutes.**

## Context

When a venue accepts an order, we need a courier. Couriers stream their location and toggle
online/offline. The dispatch rule *will* change (vehicle type, batching, fairness), so the
interviewer is watching for a design where a new rule doesn't mean rewriting the service.

## Endpoints

| Method | Path                              | Body / notes                                         |
| ------ | --------------------------------- | ---------------------------------------------------- |
| PUT    | `/couriers/:id/location`          | `{ lat, lon }`                                       |
| PUT    | `/couriers/:id/status`            | `{ status: "available" \| "offline" }`               |
| POST   | `/assignments`                    | `{ orderId, pickup: { lat, lon } }`                  |
| POST   | `/assignments/:id/complete`       | the courier is free again                            |
| GET    | `/orders/:orderId/dispatch`       | the assignment, or `{ status: "queued" }`             |

## Rules

1. Assign the **nearest available** courier to the pickup point, within **5 km**. Ties go to the
   lowest courier id (deterministic).
2. An assigned courier becomes `busy`. Clients can't set `busy` themselves, and a busy courier
   can't go offline mid-delivery.
3. No courier available → don't fail. **Queue** the order (`202`). When a courier becomes
   available (completes a delivery or comes online), dispatch queued orders in FIFO order.
4. The same `orderId` can't be dispatched twice.
5. Couriers with no known location are never assigned.

The seed data has three couriers in Helsinki (see `starter.ts`).

## Clarify before you code

- Is straight-line distance OK, or do we need routing ETA? (Straight line today.)
- What happens to a queued order nobody can take for 20 minutes? (Follow-up.)
- Who calls `/assignments`: the order service, synchronously, or an event consumer?

## Interviewer follow-ups

1. "Orders over 3 km need a car." Add it **without** editing the nearest-courier strategy.
   (Compose strategies or filters.)
2. "Couriers can reject an assignment." What's the state model now?
3. "10 000 couriers in a city." Linear scan → geospatial index (geohash / H3 buckets, Redis GEO).
4. "Two dispatcher instances pick the same courier." How do you prevent it? (Conditional update
   `WHERE status = 'available'`, leases.)

## Run

```bash
npm run serve -- 04
npm run test:ex -- 04
```
