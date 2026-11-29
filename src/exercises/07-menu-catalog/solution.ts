/**
 * ✅ Reference solution: menu catalog
 *
 * Key points
 * - Keyset (cursor) pagination: the cursor encodes the sort key of the last item returned,
 *   `(position, id)`. The next page is "everything strictly after that key", so deletes and
 *   inserts *before* the cursor can't shift the page (with offsets they would).
 * - `position` isn't unique, so the tie-breaker `id` is essential for a total order.
 * - Fetch `limit + 1` to know whether there's a next page without a COUNT.
 * - The cursor is base64url JSON. It's opaque to clients, and a bad one → 400, not a crash.
 *   (Sign it with an HMAC if you don't want clients to tamper with it.)
 * - Accent folding: `normalize('NFD')` + strip combining marks (U+0300–U+036F).
 * - Cross-venue access returns 404, not 403: don't confirm that another venue's item exists.
 * - PATCH: whitelist fields, reject unknown ones (catches client typos like `prize`).
 */
import { NotFoundError, Router, ValidationError, ok } from '../../shared/http.ts';
import { InMemoryMenuRepository, seedMenu, type MenuItem, type MenuRepository } from './starter.ts';

export { InMemoryMenuRepository, seedMenu, type MenuItem };

// ---------------------------------------------------------------------------
// Cursor
// ---------------------------------------------------------------------------

interface CursorKey {
  position: number;
  id: string;
}

export function encodeCursor(key: CursorKey): string {
  return Buffer.from(JSON.stringify([key.position, key.id])).toString('base64url');
}

export function decodeCursor(cursor: string): CursorKey {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    if (Array.isArray(parsed) && parsed.length === 2 && typeof parsed[0] === 'number' && typeof parsed[1] === 'string') {
      return { position: parsed[0], id: parsed[1] };
    }
  } catch {
    // fall through
  }
  throw new ValidationError('cursor is invalid');
}

const compareKey = (a: CursorKey, b: CursorKey) => a.position - b.position || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

// ---------------------------------------------------------------------------
// Query parsing
// ---------------------------------------------------------------------------

export const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();

export interface ListQuery {
  category?: string;
  q?: string;
  available?: boolean;
  limit: number;
  after?: CursorKey;
}

export function parseListQuery(query: Record<string, string | undefined>): ListQuery {
  const errors: string[] = [];

  let limit = 20;
  if (query.limit !== undefined) {
    limit = Number(query.limit);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) errors.push('limit must be an integer between 1 and 100');
  }

  let available: boolean | undefined;
  if (query.available !== undefined) {
    if (query.available === 'true') available = true;
    else if (query.available === 'false') available = false;
    else errors.push("available must be 'true' or 'false'");
  }

  if (errors.length) throw new ValidationError('Invalid query parameters', errors);
  return {
    category: query.category || undefined,
    q: query.q?.trim() || undefined,
    available,
    limit,
    after: query.cursor ? decodeCursor(query.cursor) : undefined,
  };
}

// ---------------------------------------------------------------------------
// Service
// ---------------------------------------------------------------------------

export type MenuPatch = Partial<Pick<MenuItem, 'name' | 'priceCents' | 'available'>>;

export class MenuService {
  constructor(private readonly repo: MenuRepository) {}

  async list(venueId: string, query: ListQuery): Promise<{ items: MenuItem[]; nextCursor: string | null }> {
    const needle = query.q ? fold(query.q) : undefined;
    const matching = (await this.repo.listByVenue(venueId))
      .filter((i) => query.category === undefined || i.category === query.category)
      .filter((i) => query.available === undefined || i.available === query.available)
      .filter((i) => needle === undefined || fold(i.name).includes(needle))
      .filter((i) => !query.after || compareKey(i, query.after) > 0)
      .sort(compareKey);

    const page = matching.slice(0, query.limit + 1);
    const hasMore = page.length > query.limit;
    const items = page.slice(0, query.limit);
    const last = items.at(-1);
    return { items, nextCursor: hasMore && last ? encodeCursor(last) : null };
  }

  async update(venueId: string, itemId: string, patch: MenuPatch): Promise<MenuItem> {
    const item = await this.repo.get(itemId);
    if (!item || item.venueId !== venueId) throw new NotFoundError('Menu item', itemId);
    const updated = { ...item, ...patch };
    await this.repo.save(updated);
    return updated;
  }
}

const PATCHABLE = new Set(['name', 'priceCents', 'available']);

export function parsePatch(body: unknown): MenuPatch {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) throw new ValidationError('Body must be an object');
  const b = body as Record<string, unknown>;
  const keys = Object.keys(b);
  const errors: string[] = [];

  if (keys.length === 0) errors.push('at least one field is required');
  for (const k of keys) if (!PATCHABLE.has(k)) errors.push(`unknown field '${k}'`);
  if ('priceCents' in b && !(typeof b.priceCents === 'number' && Number.isInteger(b.priceCents) && b.priceCents >= 0)) {
    errors.push('priceCents must be an integer >= 0');
  }
  if ('available' in b && typeof b.available !== 'boolean') errors.push('available must be a boolean');
  if ('name' in b && (typeof b.name !== 'string' || b.name.trim() === '')) errors.push('name must be a non-empty string');

  if (errors.length) throw new ValidationError('Invalid patch', errors);
  const patch: MenuPatch = {};
  if ('name' in b) patch.name = (b.name as string).trim();
  if ('priceCents' in b) patch.priceCents = b.priceCents as number;
  if ('available' in b) patch.available = b.available as boolean;
  return patch;
}

export function createApp(repo: MenuRepository = new InMemoryMenuRepository()): Router {
  const menu = new MenuService(repo);
  return new Router()
    .get('/venues/:venueId/menu-items', async (req) => ok(await menu.list(req.params.venueId!, parseListQuery(req.query))))
    .patch('/venues/:venueId/menu-items/:itemId', async (req) =>
      ok(await menu.update(req.params.venueId!, req.params.itemId!, parsePatch(req.body))),
    );
}
