# 07 · Menu catalog: filtering, cursor pagination, partial updates

**Timebox: 45 minutes.**

## Context

Venue menus can have hundreds of items, and venue staff edit prices and availability during
service. The consumer app pages through the menu while those edits happen.

## Endpoints

### `GET /venues/:venueId/menu-items`

| Query       | Meaning                                                              |
| ----------- | -------------------------------------------------------------------- |
| `category`  | exact category match                                                 |
| `q`         | substring search on name, **case- and accent-insensitive** ("creme" matches "Crème brûlée") |
| `available` | `true` / `false`                                                     |
| `limit`     | default 20, max 100                                                  |
| `cursor`    | opaque token from the previous page                                  |

The response is `{ items: [...], nextCursor: string | null }`. Order by `position`, then by
`id`, so the order is stable.

### `PATCH /venues/:venueId/menu-items/:itemId`

The body may contain `priceCents` (an integer ≥ 0), `available` (a boolean), and `name` (a non-empty string).
Unknown fields → 400. Returns the updated item.

## Requirements

1. Validate everything: bad `limit` (0, 101, "abc"), bad `available`, garbage `cursor` → 400.
2. An item that belongs to **another venue** must be indistinguishable from a missing one (404).
3. Pagination must not skip or duplicate items when an item **before** the current page is
   deleted or inserted between page requests. (This is why you use a cursor, not an offset.)
4. The cursor is opaque to clients. Encode it, don't expose your internals as the API contract.
5. PATCH with an empty body → 400. A no-op is a client bug.

## Interviewer follow-ups

1. "Offset vs keyset pagination: trade-offs?" (Jumping to page N, consistency, index usage.)
2. "What SQL does your cursor turn into?"
   `WHERE (position, id) > ($1, $2) ORDER BY position, id LIMIT $3 + 1`
3. "Two staff edit the same item." Add `ETag` / `If-Match` (optimistic concurrency).
4. "The menu is read 1000× more than written." Caching and invalidation on PATCH.

## Run

```bash
npm run serve -- 07   # curl 'localhost:3000/venues/v1/menu-items?limit=3'
npm run test:ex -- 07
```
