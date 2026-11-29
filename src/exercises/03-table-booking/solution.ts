/**
 * ✅ Reference solution: table booking
 *
 * Key points
 * - Overlap test for half-open intervals: `a.start < b.end && b.start < a.end`. With half-open
 *   ranges, back-to-back bookings simply don't overlap. No special case needed.
 * - Table choice is a Strategy (`TableSelector`). "Smallest fit" is the default, and "window
 *   first" is a new class, not a new `if`.
 * - Availability and create share one function (`pickTable`), so they can never disagree.
 * - Race: check-then-insert across `await`s lets two requests both see the table as free. The
 *   fix here is a per-restaurant `KeyedMutex`. It only works inside one process, so with several
 *   instances say "Postgres exclusion constraint on (table_id, tstzrange) WITH &&", or
 *   `SELECT … FOR UPDATE` on the table rows.
 * - DELETE is idempotent: cancelling an already-cancelled booking is still 204. Retries are safe.
 * - Party larger than any table → 422 `party_too_large`: a *permanent* "no", unlike 409
 *   `no_availability`, which may succeed at another time. Clients can show different UX.
 */
import {
  ConflictError,
  NotFoundError,
  Router,
  UnprocessableError,
  ValidationError,
  created,
  noContent,
  ok,
} from '../../shared/http.ts';
import {
  KeyedMutex,
  randomId,
  systemClock,
  type Clock,
  type IdGenerator,
} from '../../shared/deps.ts';
import {
  InMemoryBookingRepository,
  RESTAURANTS,
  type Booking,
  type BookingRepository,
  type Restaurant,
  type Table,
} from './starter.ts';

export { InMemoryBookingRepository, RESTAURANTS, type Booking, type Restaurant };

const MINUTE = 60_000;

// ---------------------------------------------------------------------------
// Table selection strategy
// ---------------------------------------------------------------------------

export interface TableSelector {
  select(freeTables: Table[], partySize: number): Table | null;
}

export const smallestFit: TableSelector = {
  select(freeTables, partySize) {
    const fitting = freeTables
      .filter((t) => t.seats >= partySize)
      .sort((a, b) => a.seats - b.seats || a.id.localeCompare(b.id));
    return fitting[0] ?? null;
  },
};

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------

const overlaps = (aStart: Date, aEnd: Date, bStart: Date, bEnd: Date) =>
  aStart < bEnd && bStart < aEnd;

function minutesOfDayUtc(d: Date): number {
  return d.getUTCHours() * 60 + d.getUTCMinutes();
}

function utcMidnight(date: string): Date {
  return new Date(`${date}T00:00:00.000Z`);
}

// ---------------------------------------------------------------------------
// Service
// ---------------------------------------------------------------------------

export interface CreateBookingCommand {
  restaurantId: string;
  partySize: number;
  startsAt: Date;
  customerName: string;
}

export class BookingService {
  private readonly mutex = new KeyedMutex();

  constructor(
    private readonly restaurants: Restaurant[],
    private readonly repo: BookingRepository,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
    private readonly selector: TableSelector = smallestFit,
  ) {}

  async availability(restaurantId: string, date: string, partySize: number): Promise<string[]> {
    const r = this.restaurant(restaurantId);
    if (!this.canEverSeat(r, partySize)) return [];

    const midnight = utcMidnight(date).getTime();
    const dayOpen = new Date(midnight + r.opensAt * MINUTE);
    const dayClose = new Date(midnight + r.closesAt * MINUTE);
    const bookings = await this.repo.findOverlapping(r.id, dayOpen, dayClose); // one query per day
    const now = this.clock.now();

    const slots: string[] = [];
    for (let m = r.opensAt; m + r.bookingMinutes <= r.closesAt; m += r.slotMinutes) {
      const start = new Date(midnight + m * MINUTE);
      if (start <= now) continue;
      const end = new Date(start.getTime() + r.bookingMinutes * MINUTE);
      if (this.pickTable(r, partySize, start, end, bookings)) slots.push(start.toISOString());
    }
    return slots;
  }

  async create(cmd: CreateBookingCommand): Promise<Booking> {
    const r = this.restaurant(cmd.restaurantId);
    this.validateSlot(r, cmd.startsAt);
    if (!this.canEverSeat(r, cmd.partySize)) {
      throw new UnprocessableError('party_too_large', `No table seats ${cmd.partySize} people`, {
        maxPartySize: Math.max(...r.tables.map((t) => t.seats)),
      });
    }

    const start = cmd.startsAt;
    const end = new Date(start.getTime() + r.bookingMinutes * MINUTE);

    // Critical section: read existing bookings + insert must not interleave per restaurant.
    return this.mutex.run(r.id, async () => {
      const existing = await this.repo.findOverlapping(r.id, start, end);
      const table = this.pickTable(r, cmd.partySize, start, end, existing);
      if (!table) {
        throw new ConflictError('no_availability', 'No table available for that time', {
          startsAt: start.toISOString(),
          partySize: cmd.partySize,
        });
      }
      const booking: Booking = {
        id: this.ids(),
        restaurantId: r.id,
        tableId: table.id,
        partySize: cmd.partySize,
        customerName: cmd.customerName,
        startsAt: start.toISOString(),
        endsAt: end.toISOString(),
        status: 'confirmed',
      };
      await this.repo.insert(booking);
      return booking;
    });
  }

  async cancel(bookingId: string): Promise<void> {
    const booking = await this.repo.get(bookingId);
    if (!booking) throw new NotFoundError('Booking', bookingId);
    if (booking.status === 'cancelled') return; // idempotent
    await this.repo.update({ ...booking, status: 'cancelled' });
  }

  private pickTable(
    r: Restaurant,
    partySize: number,
    start: Date,
    end: Date,
    bookings: Booking[],
  ): Table | null {
    const busy = new Set(
      bookings
        .filter((b) => overlaps(start, end, new Date(b.startsAt), new Date(b.endsAt)))
        .map((b) => b.tableId),
    );
    return this.selector.select(
      r.tables.filter((t) => !busy.has(t.id)),
      partySize,
    );
  }

  private validateSlot(r: Restaurant, startsAt: Date): void {
    if (startsAt <= this.clock.now()) {
      throw new UnprocessableError('start_in_past', 'startsAt must be in the future');
    }
    const minute = minutesOfDayUtc(startsAt);
    if (startsAt.getUTCSeconds() !== 0 || startsAt.getUTCMilliseconds() !== 0 || (minute - r.opensAt) % r.slotMinutes !== 0) {
      throw new UnprocessableError('invalid_slot', `startsAt must align to ${r.slotMinutes}-minute slots`);
    }
    if (minute < r.opensAt || minute + r.bookingMinutes > r.closesAt) {
      throw new UnprocessableError('outside_opening_hours', 'Booking must fit within opening hours');
    }
  }

  private canEverSeat(r: Restaurant, partySize: number): boolean {
    return r.tables.some((t) => t.seats >= partySize);
  }

  private restaurant(id: string): Restaurant {
    const r = this.restaurants.find((x) => x.id === id);
    if (!r) throw new NotFoundError('Restaurant', id);
    return r;
  }
}

// ---------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------

function parsePartySize(raw: unknown): number {
  const n = typeof raw === 'string' ? Number(raw) : raw;
  if (typeof n !== 'number' || !Number.isInteger(n) || n < 1) {
    throw new ValidationError('partySize must be an integer >= 1');
  }
  return n;
}

function parseDate(raw: string | undefined): string {
  if (!raw || !/^\d{4}-\d{2}-\d{2}$/.test(raw) || Number.isNaN(utcMidnight(raw).getTime())) {
    throw new ValidationError('date must be YYYY-MM-DD');
  }
  // Reject "2026-02-31", which Date silently rolls over
  if (utcMidnight(raw).toISOString().slice(0, 10) !== raw) throw new ValidationError('date is not a real date');
  return raw;
}

function parseCreate(restaurantId: string, body: unknown): CreateBookingCommand {
  const b = (typeof body === 'object' && body !== null ? body : {}) as Record<string, unknown>;
  const partySize = parsePartySize(b.partySize);
  const startsAt = typeof b.startsAt === 'string' ? new Date(b.startsAt) : null;
  if (!startsAt || Number.isNaN(startsAt.getTime())) {
    throw new ValidationError('startsAt must be an ISO-8601 timestamp');
  }
  if (typeof b.customerName !== 'string' || b.customerName.trim() === '') {
    throw new ValidationError('customerName is required');
  }
  return { restaurantId, partySize, startsAt, customerName: b.customerName.trim() };
}

export interface Deps {
  restaurants?: Restaurant[];
  repo?: BookingRepository;
  clock?: Clock;
  ids?: IdGenerator;
  selector?: TableSelector;
}

export function createApp(deps: Deps = {}): Router {
  const service = new BookingService(
    deps.restaurants ?? RESTAURANTS,
    deps.repo ?? new InMemoryBookingRepository(),
    deps.clock ?? systemClock,
    deps.ids ?? randomId,
    deps.selector,
  );

  return new Router()
    .get('/restaurants/:id/availability', async (req) => {
      const date = parseDate(req.query.date);
      const partySize = parsePartySize(req.query.partySize);
      const slots = await service.availability(req.params.id!, date, partySize);
      return ok({ date, partySize, slots });
    })
    .post('/restaurants/:id/bookings', async (req) => {
      const booking = await service.create(parseCreate(req.params.id!, req.body));
      return created(booking, `/bookings/${booking.id}`);
    })
    .delete('/bookings/:id', async (req) => {
      await service.cancel(req.params.id!);
      return noContent();
    });
}
