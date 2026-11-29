# 09 · Refactor: the checkout handler

**Timebox: 45 minutes.** This is a different flavour of the same rubric. You get working-ish code,
and the job is to make it *correct, testable and maintainable*, then explain why.

## Context

`starter.ts` contains `POST /checkout`, written in a hurry before a launch. It "works" on the
happy path. Production incidents so far:

- A customer was charged, and then got "out of stock".
- The confirmation email provider had an outage, and customers saw a 500 even though they'd
  been charged.
- Someone noticed order totals like `27.360000000000003`.
- A security review flagged the response body.

## Task

1. **Read it first, out loud.** List every problem you can find before you change anything.
   Aim for 8+: correctness, money, ordering of side effects, error handling, security,
   testability, naming.
2. Refactor into layers with injectable dependencies (catalog, inventory, payments, order
   repository, notifier), so every failure path can be tested with fakes.
3. Fix the bugs. Decide and document the order of side effects and what gets compensated when
   a later step fails.
4. Write tests for the failure paths, not just the happy path.

Keep the same endpoint (`POST /checkout`), but you may change the request and response contract
if you can justify it (e.g. the server owns prices).

## Talk it through

- What's the right order of *reserve stock → charge → save → notify*, and why?
- What must be **compensated** if charging fails? What if saving fails *after* charging?
- Why does the payment call need an idempotency key?
- Which failures should the customer see, and which should only be logged and retried?

## Interviewer follow-ups

1. "Saving the order fails after a successful charge." Options: refund, retry, outbox, saga.
2. "The email must eventually be sent." (Outbox + worker, at-least-once delivery.)
3. "Inventory is a separate service." Reservation with a TTL vs. decrement.

## Run

```bash
npm run test:ex -- 09
```
