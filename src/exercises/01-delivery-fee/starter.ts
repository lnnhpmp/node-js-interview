/**
 * 🚧 INCOMPLETE. Implement the endpoint described in PROMPT.md.
 *
 * Given: the domain types and an in-memory VenueProvider (pretend it's a remote service).
 * You own: validation, pricing logic, error mapping and structure.
 */
import {
  ApiRequest,
  Router,
  ServiceUnavailableError,
  UnprocessableError,
} from '../../shared/http.ts';
import { NotFoundError, ok, ValidationError } from '../../shared/http.ts';

type Location = {
  lat: number;
  lon: number;
};

export class DeliveryNotAvailableError extends Error {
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

export function getDistance(loA: Location, loB: Location): number {
  const dLat = toRad(loB.lat - loA.lat);
  const dLon = toRad(loB.lon - loA.lon);
  const latA = toRad(loA.lat);
  const latB = toRad(loB.lat);

  const a = Math.sin(dLat / 2) ** 2 + Math.cos(latA) * Math.cos(latB) * Math.sin(dLon / 2) ** 2;

  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

  return Math.round(EARTH_RADIUS_M * c); // meters
}

export function getDeliveryFee(distance: number, venue: Venue): number {
  const { basePrice, distanceRanges } = venue;
  const matchedDistanceRange = distanceRanges.find((e) => e.min <= distance && distance < e.max);
  if (!matchedDistanceRange) {
    throw new DeliveryNotAvailableError(distance);
  }
  return basePrice + matchedDistanceRange.a + Math.round((matchedDistanceRange.b * distance) / 10);
}

export function getSmallOrderSurcharge(venue: Venue, cart_value: number): number {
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

interface FieldError {
  field: string;
  message: string;
}
export function parseQuery(query: ApiRequest['query']): DeliveryPriceInput {
  const errors: FieldError[] = [];

  const venueSlug = query.venue_slug?.trim();
  if (!venueSlug) errors.push({ field: 'venue_slug', message: 'is required' });

  const cartValue = parseNumber(query.cart_value, 'cart_value', errors, {
    integer: true,
    min: 0,
  });
  const lat = parseNumber(query.user_lat, 'user_lat', errors, { min: -90, max: 90 });
  const lon = parseNumber(query.user_lon, 'user_lon', errors, { min: -180, max: 180 });

  if (errors.length > 0) throw new ValidationError('Invalid query parameters', errors);
  return { slug: venueSlug!, cartValue: cartValue!, userLocation: { lat: lat!, lon: lon! } };
}

function parseNumber(
  raw: string | undefined,
  field: string,
  errors: FieldError[],
  rules: { integer?: boolean; min?: number; max?: number },
): number | undefined {
  if (raw === undefined || raw.trim() === '') {
    errors.push({ field, message: 'is required' });
    return undefined;
  }
  const value = Number(raw);
  if (!Number.isFinite(value)) {
    errors.push({ field, message: 'must be a number' });
  } else if (rules.integer && !Number.isInteger(value)) {
    errors.push({ field, message: 'must be an integer' });
  } else if (rules.min !== undefined && value < rules.min) {
    errors.push({ field, message: `must be >= ${rules.min}` });
  } else if (rules.max !== undefined && value > rules.max) {
    errors.push({ field, message: `must be <= ${rules.max}` });
  } else {
    return value;
  }
  return undefined;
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
  const priceService = new DeliveryPricingService(venues);

  return new Router().get('/api/v1/delivery-order-price', async (req) => {
    let price = null;
    try {
      const input = parseQuery(req.query);

      price = await priceService.calculateDeliveryPrice(input);
      return ok(price);
    } catch (err) {
      if (err instanceof DeliveryNotAvailableError) {
        throw new UnprocessableError('delivery_not_available', err.message, {
          distance: err.distance,
        });
      }
      throw err;
    }
  });
}
