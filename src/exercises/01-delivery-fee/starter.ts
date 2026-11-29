/**
 * 🚧 INCOMPLETE. Implement the endpoint described in PROMPT.md.
 *
 * Given: the domain types and an in-memory VenueProvider (pretend it's a remote service).
 * You own: validation, pricing logic, error mapping and structure.
 */
import { Router, ServiceUnavailableError, UnprocessableError } from '../../shared/http.ts';
import { NotFoundError } from '../../shared/http.ts';

type Location = {
  lat: number;
  lon: number;
};

class DeliveryNotAvailableError extends Error {
  readonly distance: number;
  constructor(distance: number) {
    super(`Delivery is not available for this distance: ${distance}`);
    this.distance = distance;
  }
}

export interface DistanceRange {
  min: number;
  /** 0 = delivery not available from `min` onwards */
  max: number;
  a: number;
  b: number;
}

export interface DeliveryPriceOutput {
  total_price: number;
  small_order_surcharge: number;
  cart_value: number;
  delivery: { fee: number; distance: number };
}

export interface DeliveryPriceInput {
  slug: string;
  cartValue: number;
  userLocation: Location;
}

export interface Venue {
  slug: string;
  location: Location;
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

const EARTH_RADIUS_M = 6_371_000; // mean Earth radius in meters

const toRad = (deg: number) => (deg * Math.PI) / 180;

function getDistance(loA: Location, loB: Location): number {
  const dLat = toRad(loB.lat - loA.lat);
  const dLon = toRad(loB.lon - loA.lon);
  const latA = toRad(loA.lat);
  const latB = toRad(loB.lat);

  const a = Math.sin(dLat / 2) ** 2 + Math.cos(latA) * Math.cos(latB) * Math.sin(dLon / 2) ** 2;

  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

  return Math.round(EARTH_RADIUS_M * c); // meters
}

function getDeliveryFee(distance: number, venue: Venue): number {
  const { basePrice, distanceRanges } = venue;
  const matchedDistanceRange = distanceRanges.find((e) => e.min <= distance && distance < e.max);
  if (!matchedDistanceRange) {
    throw new DeliveryNotAvailableError(distance);
  }
  return basePrice + matchedDistanceRange.a + Math.round((matchedDistanceRange.b * distance) / 10);
}

function getSmallOrderSurcharge(venue: Venue, cart_value: number): number {
  return Math.max(venue.orderMinimumNoSurcharge - cart_value, 0);
}

function calculatePrice(venue: Venue, cartValue: number, userLocation: Location) {
  const small_order_surcharge = getSmallOrderSurcharge(venue, cartValue);
  const distance = getDistance(venue.location, userLocation);
  const deliveryFee = getDeliveryFee(distance, venue);

  return {
    total_price: cartValue + small_order_surcharge + deliveryFee,
    small_order_surcharge,
    cart_value: cartValue,
    delivery: { fee: deliveryFee, distance },
  };
}

export class DeliveryPricingService {
  constructor(private readonly venues: VenueProvider) {}

  async calculateDeliveryPrice(input: DeliveryPriceInput): Promise<DeliveryPriceOutput> {
    let venue: Venue | null = null;
    try {
      venue = await this.venues.getVenue(input.slug);
    } catch (err) {
      console.error(`cannot find venue ${input.slug} because service is temporarily not available`);
      throw new ServiceUnavailableError('venue service is not available');
    }
    if (!venue) {
      throw new NotFoundError('Unknown venue: ', input.slug);
    }
    return calculatePrice(venue, input.cartValue, input.userLocation);
  }
}

export function createApp(venues: VenueProvider = new InMemoryVenueProvider()): Router {
  void venues;
  return new Router().get('/api/v1/delivery-order-price', async (req) => {
    // TODO: validate → fetch venue → calculate → respond
    const { venue_slug, cart_value, user_lat, user_lon } = req.query;
    if (!venue_slug || !cart_value || !user_lat || !user_lon) {
      throw new Error('invalid');
    }
    let price = null;
    const priceService = new DeliveryPricingService(venues);
    try {
      price = priceService.calculateDeliveryPrice({
        slug: venue_slug,
        cartValue: Number(cart_value),
        userLocation: {
          lat: Number(user_lat),
          lon: Number(user_lon),
        },
      });
    } catch (err) {
      if (err instanceof DeliveryNotAvailableError) {
        throw new UnprocessableError('delivery_not_available', err.message, {
          distance: err.distance,
        });
      }
      throw err;
    }

    return {
      status: 200,
      body: price,
    };
  });
}
