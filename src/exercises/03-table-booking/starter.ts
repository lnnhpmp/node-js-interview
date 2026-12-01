/**
 * 🚧 INCOMPLETE. Implement the API in PROMPT.md.
 *
 * Given: restaurant config, a booking repository (async, like a real DB, so races are real).
 * You own: validation, availability, table selection, overlap rules, concurrency.
 */
import {
  ConflictError,
  created,
  NotFoundError,
  Router,
  UnprocessableError,
  ValidationError,
} from '../../shared/http.ts';
import { randomId, systemClock, type Clock, type IdGenerator } from '../../shared/deps.ts';

export interface Table {
  id: string;
  seats: number;
}

export interface Restaurant {
  id: string;
  tables: Table[];
  /** Minutes after midnight UTC */
  opensAt: number;
  closesAt: number;
  slotMinutes: number;
  bookingMinutes: number;
}

export type BookingStatus = 'confirmed' | 'cancelled';

export interface Booking {
  id: string;
  restaurantId: string;
  tableId: string;
  partySize: number;
  customerName: string;
  startsAt: string;
  endsAt: string;
  status: BookingStatus;
}

export const RESTAURANTS: Restaurant[] = [
  {
    id: 'r1',
    tables: [
      { id: 't2a', seats: 2 },
      { id: 't2b', seats: 2 },
      { id: 't4', seats: 4 },
      { id: 't8', seats: 8 },
    ],
    opensAt: 11 * 60,
    closesAt: 22 * 60,
    slotMinutes: 30,
    bookingMinutes: 90,
  },
];

export interface BookingRepository {
  get(id: string): Promise<Booking | null>;
  /** Confirmed bookings of a restaurant that overlap [from, to) */
  findOverlapping(restaurantId: string, from: Date, to: Date): Promise<Booking[]>;
  insert(booking: Booking): Promise<Booking>;
  update(booking: Booking): Promise<void>;
}

export class InMemoryBookingRepository implements BookingRepository {
  private readonly bookings = new Map<string, Booking>();

  async get(id: string): Promise<Booking | null> {
    const b = this.bookings.get(id);
    return b ? { ...b } : null;
  }

  async findOverlapping(restaurantId: string, from: Date, to: Date): Promise<Booking[]> {
    await tick(); // simulate I/O latency so concurrent requests can interleave
    return [...this.bookings.values()]
      .filter(
        (b) =>
          b.restaurantId === restaurantId &&
          b.status === 'confirmed' &&
          new Date(b.startsAt) < to &&
          from < new Date(b.endsAt),
      )
      .map((b) => ({ ...b }));
  }

  async insert(booking: Booking): Promise<Booking> {
    await tick();
    this.bookings.set(booking.id, { ...booking });
    return booking;
  }

  async update(booking: Booking): Promise<void> {
    await tick();
    this.bookings.set(booking.id, { ...booking });
  }

  all(): Booking[] {
    return [...this.bookings.values()];
  }
}

const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

export interface Deps {
  restaurants?: Restaurant[];
  repo?: BookingRepository;
  clock?: Clock;
  ids?: IdGenerator;
}
const isMinInteger = (n: unknown, min: number) =>
  typeof n === 'number' && Number.isInteger(n) && n >= min;

const parseBody = (
  body: unknown,
): { partySize: number; startsAt: string; customerName: string } => {
  const errors: { field: string; message: string }[] = [];
  const b = (typeof body === 'object' && body !== null ? body : {}) as Record<string, unknown>;
  if (!isMinInteger(b.partySize, 1)) {
    errors.push({ field: 'partySize', message: 'must be a positive integer' });
  }
  if (typeof b.customerName !== 'string' || !b.customerName.trim()) {
    errors.push({ field: 'customerName', message: 'must be a non-empty string' });
  }
  // Validate startsAt is a valid ISO date string and not in the past
  if (
    typeof b.startsAt !== 'string' ||
    Number.isNaN(Date.parse(b.startsAt)) ||
    new Date(b.startsAt).toISOString() !== b.startsAt ||
    new Date(b.startsAt) < new Date()
  ) {
    errors.push({ field: 'startsAt', message: 'must be an ISO date string and not in the past' });
  }

  if (errors.length > 0) {
    throw new ValidationError('Invalid request body', errors);
  }
  return {
    partySize: Number(b.partySize),
    startsAt: b.startsAt as string,
    customerName: b.customerName as string,
  };
};

const parseRestaurantId = (id: string | undefined, restaurants: Restaurant[]): string => {
  if (!id || !id.trim()) {
    throw new ValidationError('Restaurant ID is required');
  }
  if (!restaurants.find((r) => r.id === id)) {
    throw new NotFoundError(`Restaurant with ID ${id} not found`);
  }
  return id;
};

const getSmallestTable = (tables: Table[], partySize: number): Table | null => {
  const suitableTables = tables.filter((table) => table.seats >= partySize);
  if (suitableTables.length === 0) {
    return null;
  }
  return suitableTables.reduce((smallest, table) =>
    table.seats < smallest.seats ? table : smallest,
  );
};

export class BookingService {
  constructor(private readonly deps: Deps) {}

  async createBooking(
    restaurantId: string,
    partySize: number,
    customerName: string,
    startsAt: Date,
  ): Promise<Booking> {
    const endsAt = new Date(startsAt.getTime() + 90 * 60 * 1000); // 90 minutes later
    const overlapping = await this.deps?.repo?.findOverlapping(restaurantId, startsAt, endsAt);
    if (overlapping !== undefined && overlapping.length > 0) {
      throw new ConflictError('no_availability', 'The booking overlaps with an existing booking');
    }
    const smallestTable = getSmallestTable(
      this.deps?.restaurants?.find((r) => r.id === restaurantId)?.tables ?? [],
      partySize,
    );
    if (!smallestTable) {
      throw new ConflictError('no_availability', 'No suitable table available for the party size');
    }

    const booking = await this.deps?.repo?.insert({
      id: randomId(),
      restaurantId,
      tableId: smallestTable.id,
      endsAt: endsAt.toISOString(),
      status: 'confirmed',
      partySize,
      startsAt: startsAt.toISOString(),
      customerName,
    });

    if (!booking) throw new UnprocessableError('booking_failed', 'Booking could not be created');
    return booking;
  }
}

export function createApp(deps: Deps = {}): Router {
  const {
    restaurants = RESTAURANTS,
    repo = new InMemoryBookingRepository(),
    clock = systemClock,
    ids = randomId,
  } = deps;
  const booking = new BookingService({ restaurants, repo, clock, ids });

  return new Router()
    .get('/restaurants/:id/availability', () => {
      throw new Error('Not implemented');
    })
    .post('/restaurants/:id/bookings', async (req) => {
      const restaurantId = parseRestaurantId(req.params.id, restaurants);
      const { partySize, startsAt, customerName } = parseBody(req.body);
      const newBooking = await booking.createBooking(
        restaurantId,
        partySize,
        customerName,
        new Date(startsAt),
      );
      return created(newBooking);
    })
    .delete('/bookings/:id', () => {
      throw new Error('Not implemented');
    });
}
