# 05 · Promo code engine (extensible rules)

**Timebox: 45 minutes.** This one is about OOP and extensibility: marketing invents a new promo
type every month.

## Endpoint

`POST /checkout/quote`

```json
{
  "customerId": "c1",
  "venueId": "v1",
  "subtotalCents": 3000,
  "deliveryFeeCents": 390,
  "promoCodes": ["WELCOME10", "freedelivery"]
}
```

```json
200 OK
{
  "subtotalCents": 3000,
  "deliveryFeeCents": 390,
  "discounts": [
    { "code": "WELCOME10", "amountCents": 300 },
    { "code": "FREEDELIVERY", "amountCents": 390 }
  ],
  "rejected": [],
  "totalCents": 2700
}
```

## Promotion types

| Type            | Effect                                                     |
| --------------- | ---------------------------------------------------------- |
| `percentage`    | `value`% off the subtotal, optionally capped by `maxDiscountCents` |
| `fixed`         | `value` cents off the subtotal                             |
| `free_delivery` | delivery fee becomes 0                                     |

## Conditions (all must pass)

| Condition       | Meaning                                       |
| --------------- | --------------------------------------------- |
| `min_subtotal`  | `subtotalCents >= cents`                      |
| `first_order`   | the customer has no previous orders          |
| `valid_between` | `from <= now < to`                            |
| `venues`        | only at these `venueIds`                      |

## Rules

1. Codes are case-insensitive. Unknown or ineligible codes don't fail the request. They go to
   `rejected: [{ code, reason }]` with a machine-readable reason.
2. A promo with `stackable: false` can't be combined with any other promo. If one is present,
   apply only it; the others are rejected with `not_stackable`.
3. Percentage discounts are computed on the **original subtotal** (no compounding). Subtotal
   discounts together can never exceed the subtotal.
4. Same code twice → apply once.
5. Adding a new promo type or condition must not require editing a giant `switch` in the service.

## Interviewer follow-ups

1. "Add `max_uses_per_customer`." Which component needs new data? Is it a race?
2. "If two non-stackable codes are given, pick the one that saves the customer the most."
3. "Promos are configured in an admin tool." How do you validate a promo definition?
4. "Show the customer *why* a code was rejected." (Reason codes → i18n messages client-side.)

## Run

```bash
npm run serve -- 05
npm run test:ex -- 05
```
