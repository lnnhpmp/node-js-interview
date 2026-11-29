/**
 * 🚧 INCOMPLETE. Implement the API in PROMPT.md.
 *
 * Given: restaurant config, a booking repository (async, like a real DB, so races are real).
 * You own: validation, availability, table selection, overlap rules, concurrency.
 */
import { Router } from '../../shared/http.ts';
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
  insert(booking: Booking): Promise<void>;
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

  async insert(booking: Booking): Promise<void> {
    await tick();
    this.bookings.set(booking.id, { ...booking });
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

export function createApp(deps: Deps = {}): Router {
  const {
    restaurants = RESTAURANTS,
    repo = new InMemoryBookingRepository(),
    clock = systemClock,
    ids = randomId,
  } = deps;
  void restaurants;
  void repo;
  void clock;
  void ids;

  return new Router()
    .get('/restaurants/:id/availability', () => {
      throw new Error('Not implemented');
    })
    .post('/restaurants/:id/bookings', () => {
      throw new Error('Not implemented');
    })
    .delete('/bookings/:id', () => {
      throw new Error('Not implemented');
    });
}
