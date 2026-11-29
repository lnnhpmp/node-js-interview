# 00 · Warm-up: the API skeleton from memory

**Timebox: 5 minutes.** Repeat until it's muscle memory.

## Why

CodePair gives you one empty file and no framework you can rely on. Spending 15 of your 45
minutes fighting boilerplate is the most common way to run out of time. Every later exercise
imports `src/shared/http.ts`. This drill makes sure you can produce a small version of it on
the spot.

## Task

In `starter.ts`, with no imports, write:

1. An `HttpError` class (`status`, `code`, `message`) plus at least `ValidationError` (400) and
   `NotFoundError` (404).
2. A minimal `App` with `get(path, handler)` / `post(path, handler)` and
   `handle({ method, url, body })` that:
   - matches `:param` segments and parses the query string,
   - maps a thrown `HttpError` to `{ status, body: { error: { code, message } } }`,
   - maps any other error to a generic `500` that **does not leak** the message,
   - returns `404` for unknown routes.
3. One resource, kept in memory:
   - `POST /venues` with `{ "name": string }` returns `201` with `{ id, name }`, or `400` if the name is missing or blank
   - `GET /venues/:id` returns `200` with `{ id, name }`, or `404`

Export `createApp()` returning the app.

## Talk it through

- Why a single error type hierarchy instead of `res.status(400)` sprinkled everywhere?
- What's the one error-shape contract your clients can rely on?
- Where would logging / request ids go? (Middleware.)

## Then

```bash
npm run test:ex -- 00 --solution   # see the reference tests
npm run test:ex -- 00              # write your own in starter.test.ts
```
