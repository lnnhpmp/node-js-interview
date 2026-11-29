# 01 · Delivery Order Price Calculator

**Timebox: 45 minutes.** A classic food-delivery backend task. Do it first,
and do it again at the end of your prep.

## Context

When a customer checks out, the app asks the backend for the final price: cart value, a
surcharge for small orders, and a distance-based delivery fee. Venue pricing config lives in
another service. You get a `VenueProvider` for it, and you must treat it as a remote call that
can be slow or fail.

## Endpoint

```
GET /api/v1/delivery-order-price?venue_slug=demo-venue-helsinki&cart_value=1000&user_lat=60.17094&user_lon=24.93087
```

```json
200 OK
{
  "total_price": 1190,
  "small_order_surcharge": 0,
  "cart_value": 1000,
  "delivery": { "fee": 190, "distance": 177 }
}
```

All money is in **integer cents**. Distance is in **meters** (an integer).

## Pricing rules

The venue config gives you:

| Field                        | Meaning                                                                  |
| ---------------------------- | ------------------------------------------------------------------------ |
| `location: { lat, lon }`     | where the venue is                                                       |
| `orderMinimumNoSurcharge`    | carts below this pay `small_order_surcharge = minimum - cart_value`      |
| `basePrice`                  | base delivery fee                                                        |
| `distanceRanges`             | `[{ min, max, a, b }]`, the range applies when `min <= distance < max`   |

- `delivery.fee = basePrice + a + round(b * distance / 10)`
- A range with `max: 0` means **delivery is not available** at `distance >= min`.
- `distance` is the straight-line (haversine) distance between the user and the venue,
  rounded to whole meters.
- `total_price = cart_value + small_order_surcharge + delivery.fee`

## Requirements

1. Validate the query: all four params are required. `cart_value` is a non-negative integer,
   `user_lat` is in -90..90, `user_lon` is in -180..180. Respond with a helpful 400 that lists
   **every** invalid field, not just the first one.
2. Unknown venue → 404.
3. Out of delivery range → pick a status, a machine-readable error code, and justify both.
4. Venue service throws or is down → don't return a raw 500 and don't leak the upstream error.
5. Keep the pricing math **separate from HTTP** so it can be unit-tested on its own.

## Clarify before you code (ask the interviewer)

- Rounding: half-up? Banker's? (Assume `Math.round`.)
- Is a cart value of `0` valid?
- Should the range boundaries be inclusive or exclusive? (Spec above: `min <= d < max`.)
- Are lat/lon allowed to be strings like `"60.1"`? (They arrive as query strings anyway.)

## Interviewer follow-ups (read only after v1 works)

1. "Add rush-hour pricing: Friday 15:00–19:00 UTC multiplies the delivery fee by 1.2."
   Where does `now` come from? How do you test it?
2. "Free delivery when the cart value is ≥ €200." Where does this rule live? What if
   marketing wants to change it weekly?
3. "The venue service p99 is 2 s." Use a timeout, a cache with a TTL, and decide what's safe
   to cache.
4. "Venue static info and dynamic pricing are two separate endpoints." Fetch them in parallel.
5. "Add a `cap` on the delivery fee of €15." Whose config is that?

## Run

```bash
npm run serve -- 01   # then: curl 'localhost:3000/api/v1/delivery-order-price?venue_slug=demo-venue-helsinki&cart_value=1000&user_lat=60.17094&user_lon=24.93087'
npm run test:ex -- 01
```
