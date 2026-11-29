# 03 · Restaurant table booking

**Timebox: 45 minutes.** A common interview question in API form: "design a table
booking system."

## Context

Restaurants have tables of different sizes. Customers book a table for a party; a booking
blocks that table for **90 minutes**. Bookings start on **30-minute** slots within opening
hours. All times are **UTC** for this exercise.

## Endpoints

| Method | Path                                                         | Result                           |
| ------ | ------------------------------------------------------------ | -------------------------------- |
| GET    | `/restaurants/:id/availability?date=2026-01-02&partySize=4`  | `{ date, partySize, slots: [] }` |
| POST   | `/restaurants/:id/bookings`                                  | `201` booking                    |
| DELETE | `/bookings/:id`                                              | cancel                           |

Create body: `{ "partySize": 4, "startsAt": "2026-01-02T18:00:00Z", "customerName": "Ana" }`

Booking: `{ id, restaurantId, tableId, partySize, customerName, startsAt, endsAt, status }`

## Requirements

1. Pick the **smallest table that fits** the party (don't seat 2 people at the 8-top).
2. Two bookings on the same table must not overlap. Back-to-back is fine (18:00–19:30 and
   19:30–21:00).
3. Validation: `partySize` is an integer ≥ 1, `startsAt` is a valid ISO time, aligned to a slot, and
   **in the future**. The whole 90 minutes must fit within opening hours.
4. No table available → `409 no_availability`. Party larger than the biggest table → you decide,
   and explain your choice.
5. Availability lists every slot start that would succeed for that party size right now.
6. Cancelling frees the table. Decide what cancelling twice returns.

## Clarify before you code

- Time zones: in reality a restaurant has a local time zone. How would you model that?
- Can a big party be split across tables? (Assume no.)
- Do we need to hold a table while the user fills in their details? (Follow-up.)

## Interviewer follow-ups

1. "Two people click 'book' on the last table at the same time." Show that it's broken, then fix
   it. What's your fix in Postgres? (Exclusion constraint on `tstzrange`, `SELECT … FOR UPDATE`,
   serializable isolation.)
2. "Restaurants want a 15-minute cleaning buffer between bookings."
3. "Make table selection pluggable: some restaurants prefer window tables first." (Strategy.)
4. "Availability is called 100× more than create." Caching? Precomputing?

## Run

```bash
npm run serve -- 03
npm run test:ex -- 03
```
