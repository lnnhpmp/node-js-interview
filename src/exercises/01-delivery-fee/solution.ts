/**
 * ✅ Reference solution: Delivery Order Price Calculator
 *
 * Key points
 * - Three layers: `parseQuery` (HTTP → typed input), `DeliveryPricingService` (orchestration
 *   and the remote call), pure functions (`calculatePrice`, `deliveryFee`, `haversineMeters`).
 *   The pure functions hold all the rules and need no mocks to test.
 * - Domain errors (`DeliveryNotAvailableError`) know nothing about HTTP. The handler maps
 *   them to status codes. Pricing logic stays reusable from a queue consumer, a CLI, etc.
 * - Validation collects *all* field errors, which is nicer for API clients.
 * - Out of range → 422 `delivery_not_available`: the request is well-formed, but the business
 *   rules reject it. (400 is also defensible. What matters is being consistent and having a code.)
 * - Upstream failure → 503 with a stable code. Log the cause, don't leak it.
 * - Integer cents everywhere; round once per *defined* step (the distance component).
 */
import {
  NotFoundError,
  Router,
  ServiceUnavailableError,
  UnprocessableError,
  ValidationError,
  ok,
  type ApiRequest,
} from '../../shared/http.ts';
import {
  HELSINKI_VENUE,
  InMemoryVenueProvider,
  type Venue,
  type VenueProvider,
} from './starter.ts';

export { HELSINKI_VENUE, InMemoryVenueProvider, type Venue, type VenueProvider };

// ---------------------------------------------------------------------------
// Domain (pure)
// ---------------------------------------------------------------------------

export interface Coordinates {
  lat: number;
  lon: number;
}

export interface PriceQuote {
  total_price: number;
  small_order_surcharge: number;
  cart_value: number;
  delivery: { fee: number; distance: number };
}

export class DeliveryNotAvailableError extends Error {
  readonly distance: number;
  constructor(distance: number) {
    super(`Delivery is not available for a distance of ${distance} m`);
    this.distance = distance;
  }
}

const EARTH_RADIUS_M = 6_371_000;
const toRad = (deg: number) => (deg * Math.PI) / 180;

export function haversineMeters(from: Coordinates, to: Coordinates): number {
  const dLat = toRad(to.lat - from.lat);
  const dLon = toRad(to.lon - from.lon);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(from.lat)) * Math.cos(toRad(to.lat)) * Math.sin(dLon / 2) ** 2;
  return Math.round(2 * EARTH_RADIUS_M * Math.asin(Math.sqrt(h)));
}

export function deliveryFee(venue: Venue, distance: number): number {
  const range = venue.distanceRanges.find(
    (r) => distance >= r.min && (r.max === 0 || distance < r.max),
  );
  if (!range || range.max === 0) throw new DeliveryNotAvailableError(distance);
  return venue.basePrice + range.a + Math.round((range.b * distance) / 10);
}

export function calculatePrice(venue: Venue, cartValue: number, user: Coordinates): PriceQuote {
  const distance = haversineMeters(user, venue.location);
  const fee = deliveryFee(venue, distance);
  const surcharge = Math.max(0, venue.orderMinimumNoSurcharge - cartValue);
  return {
    total_price: cartValue + surcharge + fee,
    small_order_surcharge: surcharge,
    cart_value: cartValue,
    delivery: { fee, distance },
  };
}

// ---------------------------------------------------------------------------
// Application service (orchestrates the remote call)
// ---------------------------------------------------------------------------

export interface QuoteInput {
  venueSlug: string;
  cartValue: number;
  user: Coordinates;
}

export class DeliveryPricingService {
  constructor(private readonly venues: VenueProvider) {}

  async quote(input: QuoteInput): Promise<PriceQuote> {
    let venue: Venue | null;
    try {
      venue = await this.venues.getVenue(input.venueSlug);
    } catch (err) {
      console.error('[venue-provider] failed', { slug: input.venueSlug, err });
      throw new ServiceUnavailableError('Venue information is temporarily unavailable');
    }
    if (!venue) throw new NotFoundError('Venue', input.venueSlug);
    return calculatePrice(venue, input.cartValue, input.user);
  }
}

// ---------------------------------------------------------------------------
// HTTP edge
// ---------------------------------------------------------------------------

interface FieldError {
  field: string;
  message: string;
}

export function parseQuery(query: ApiRequest['query']): QuoteInput {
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
  return { venueSlug: venueSlug!, cartValue: cartValue!, user: { lat: lat!, lon: lon! } };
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

export function createApp(venues: VenueProvider = new InMemoryVenueProvider()): Router {
  const pricing = new DeliveryPricingService(venues);

  return new Router().get('/api/v1/delivery-order-price', async (req) => {
    const input = parseQuery(req.query);
    try {
      return ok(await pricing.quote(input));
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
