/**
 * 🚧 INCOMPLETE. Implement the endpoint described in PROMPT.md.
 *
 * Given: the domain types and an in-memory VenueProvider (pretend it's a remote service).
 * You own: validation, pricing logic, error mapping and structure.
 */
import { Router } from '../../shared/http.ts';

export interface DistanceRange {
  min: number;
  /** 0 = delivery not available from `min` onwards */
  max: number;
  a: number;
  b: number;
}

export interface Venue {
  slug: string;
  location: { lat: number; lon: number };
  orderMinimumNoSurcharge: number;
  basePrice: number;
  distanceRanges: DistanceRange[];
}

/** Remote dependency. Treat every call as slow and fallible. */
export interface VenueProvider {
  getVenue(slug: string): Promise<Venue | null>;
}

export class InMemoryVenueProvider implements VenueProvider {
  constructor(private readonly venues: Venue[] = [HELSINKI_VENUE]) {}

  async getVenue(slug: string): Promise<Venue | null> {
    return this.venues.find((v) => v.slug === slug) ?? null;
  }
}

export const HELSINKI_VENUE: Venue = {
  slug: 'demo-venue-helsinki',
  location: { lat: 60.17012143, lon: 24.92813512 },
  orderMinimumNoSurcharge: 1000,
  basePrice: 190,
  distanceRanges: [
    { min: 0, max: 500, a: 0, b: 0 },
    { min: 500, max: 1000, a: 100, b: 0 },
    { min: 1000, max: 1500, a: 200, b: 0 },
    { min: 1500, max: 2000, a: 200, b: 1 },
    { min: 2000, max: 0, a: 0, b: 0 },
  ],
};

export function createApp(venues: VenueProvider = new InMemoryVenueProvider()): Router {
  void venues;
  return new Router().get('/api/v1/delivery-order-price', () => {
    // TODO: validate → fetch venue → calculate → respond
    throw new Error('Not implemented');
  });
}
