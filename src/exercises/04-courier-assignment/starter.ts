/**
 * 🚧 INCOMPLETE. Implement the API in PROMPT.md.
 *
 * Given: domain types, seed couriers, a distance helper.
 * You own: everything else. Aim for a design where the dispatch rule is pluggable.
 */
import { Router } from '../../shared/http.ts';
import { randomId, type IdGenerator } from '../../shared/deps.ts';
import type { Coordinates } from '../../shared/geo.ts';

export { distanceMeters, isValidCoordinates, type Coordinates } from '../../shared/geo.ts';

export type Vehicle = 'bike' | 'car';
export type CourierStatus = 'available' | 'busy' | 'offline';

export interface Courier {
  id: string;
  name: string;
  vehicle: Vehicle;
  status: CourierStatus;
  location: Coordinates | null;
}

export interface Assignment {
  id: string;
  orderId: string;
  courierId: string;
  pickup: Coordinates;
  distanceMeters: number;
  status: 'assigned' | 'completed';
}

/** A few couriers around Helsinki city centre. */
export function seedCouriers(): Courier[] {
  return [
    { id: 'c1', name: 'Aino', vehicle: 'bike', status: 'available', location: { lat: 60.1699, lon: 24.9384 } },
    { id: 'c2', name: 'Eero', vehicle: 'car', status: 'available', location: { lat: 60.1841, lon: 24.9521 } },
    { id: 'c3', name: 'Linnea', vehicle: 'bike', status: 'offline', location: null },
  ];
}

export interface Deps {
  couriers?: Courier[];
  ids?: IdGenerator;
}

export function createApp(deps: Deps = {}): Router {
  const { couriers = seedCouriers(), ids = randomId } = deps;
  void couriers;
  void ids;

  return new Router()
    .put('/couriers/:id/location', () => {
      throw new Error('Not implemented');
    })
    .put('/couriers/:id/status', () => {
      throw new Error('Not implemented');
    })
    .post('/assignments', () => {
      throw new Error('Not implemented');
    })
    .post('/assignments/:id/complete', () => {
      throw new Error('Not implemented');
    })
    .get('/orders/:orderId/dispatch', () => {
      throw new Error('Not implemented');
    });
}
