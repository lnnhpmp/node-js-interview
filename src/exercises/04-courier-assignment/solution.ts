/**
 * ✅ Reference solution: courier assignment
 *
 * Key points
 * - `CourierSelectionStrategy` is the seam: the service doesn't know *how* a courier is chosen.
 *   New rules are new strategies or filters (open/closed principle), e.g.
 *   `new NearestCourierStrategy(5000, [onlyVehicles(['car'])])`.
 * - Status changes are guarded by the service: `busy` is system-owned, and a busy courier can't go
 *   offline or available by request. The *service* enforces the invariant, not the client.
 * - "No courier" isn't an error, it's a state: `202 Accepted` + queue. Any event that can create
 *   capacity (completion, coming online, moving into range) calls `drainQueue()`.
 * - Determinism: ties are broken by id, so tests don't flake.
 * - Scale talk: a linear scan is fine for hundreds of couriers. Beyond that, a spatial index
 *   (geohash/H3 buckets, Redis GEOSEARCH). Across instances, claim a courier with a conditional
 *   update (`UPDATE couriers SET status='busy' WHERE id=? AND status='available'`).
 */
import { ConflictError, NotFoundError, Router, ValidationError, accepted, created, ok } from '../../shared/http.ts';
import { randomId, type IdGenerator } from '../../shared/deps.ts';
import { distanceMeters, isValidCoordinates, type Coordinates } from '../../shared/geo.ts';
import { seedCouriers, type Assignment, type Courier, type CourierStatus, type Vehicle } from './starter.ts';

export { seedCouriers, type Assignment, type Courier };

// ---------------------------------------------------------------------------
// Strategy
// ---------------------------------------------------------------------------

export interface DispatchRequest {
  orderId: string;
  pickup: Coordinates;
}

export interface Selection {
  courier: Courier;
  distanceMeters: number;
}

export interface CourierSelectionStrategy {
  select(request: DispatchRequest, available: Courier[]): Selection | null;
}

export type CandidateFilter = (courier: Courier, request: DispatchRequest) => boolean;

export const onlyVehicles =
  (vehicles: Vehicle[]): CandidateFilter =>
  (courier) =>
    vehicles.includes(courier.vehicle);

export class NearestCourierStrategy implements CourierSelectionStrategy {
  constructor(
    private readonly maxDistanceMeters = 5_000,
    private readonly filters: CandidateFilter[] = [],
  ) {}

  select(request: DispatchRequest, available: Courier[]): Selection | null {
    let best: Selection | null = null;
    for (const courier of available) {
      if (!courier.location) continue;
      if (!this.filters.every((f) => f(courier, request))) continue;
      const d = distanceMeters(courier.location, request.pickup);
      if (d > this.maxDistanceMeters) continue;
      if (!best || d < best.distanceMeters || (d === best.distanceMeters && courier.id < best.courier.id)) {
        best = { courier, distanceMeters: d };
      }
    }
    return best;
  }
}

// ---------------------------------------------------------------------------
// Service
// ---------------------------------------------------------------------------

export type DispatchResult = { status: 'assigned'; assignment: Assignment } | { status: 'queued'; orderId: string };

export class DispatchService {
  private readonly couriers = new Map<string, Courier>();
  private readonly assignments = new Map<string, Assignment>();
  private readonly assignmentByOrder = new Map<string, string>();
  private readonly queue: DispatchRequest[] = [];

  constructor(
    couriers: Courier[],
    private readonly strategy: CourierSelectionStrategy,
    private readonly ids: IdGenerator,
  ) {
    for (const c of couriers) this.couriers.set(c.id, { ...c });
  }

  updateLocation(courierId: string, location: Coordinates): Courier {
    const courier = this.courier(courierId);
    courier.location = location;
    this.drainQueue();
    return { ...courier };
  }

  setStatus(courierId: string, status: Exclude<CourierStatus, 'busy'>): Courier {
    const courier = this.courier(courierId);
    if (courier.status === 'busy') {
      throw new ConflictError('courier_busy', 'Courier is on a delivery; complete it first');
    }
    courier.status = status;
    if (status === 'available') this.drainQueue();
    return { ...courier };
  }

  dispatch(request: DispatchRequest): DispatchResult {
    if (this.assignmentByOrder.has(request.orderId) || this.queue.some((q) => q.orderId === request.orderId)) {
      throw new ConflictError('already_dispatched', `Order '${request.orderId}' is already dispatched`);
    }
    const assignment = this.tryAssign(request);
    if (assignment) return { status: 'assigned', assignment };
    this.queue.push(request);
    return { status: 'queued', orderId: request.orderId };
  }

  complete(assignmentId: string): Assignment {
    const assignment = this.assignments.get(assignmentId);
    if (!assignment) throw new NotFoundError('Assignment', assignmentId);
    if (assignment.status === 'completed') return { ...assignment }; // idempotent

    assignment.status = 'completed';
    this.courier(assignment.courierId).status = 'available';
    this.drainQueue();
    return { ...assignment };
  }

  dispatchStatus(orderId: string): DispatchResult {
    const id = this.assignmentByOrder.get(orderId);
    if (id) return { status: 'assigned', assignment: { ...this.assignments.get(id)! } };
    if (this.queue.some((q) => q.orderId === orderId)) return { status: 'queued', orderId };
    throw new NotFoundError('Dispatch for order', orderId);
  }

  private tryAssign(request: DispatchRequest): Assignment | null {
    const available = [...this.couriers.values()].filter((c) => c.status === 'available');
    const selection = this.strategy.select(request, available);
    if (!selection) return null;

    selection.courier.status = 'busy';
    const assignment: Assignment = {
      id: this.ids(),
      orderId: request.orderId,
      courierId: selection.courier.id,
      pickup: request.pickup,
      distanceMeters: selection.distanceMeters,
      status: 'assigned',
    };
    this.assignments.set(assignment.id, assignment);
    this.assignmentByOrder.set(request.orderId, assignment.id);
    return { ...assignment };
  }

  /** FIFO, but a far-away head of queue must not block orders others can take. */
  private drainQueue(): void {
    for (let i = 0; i < this.queue.length; ) {
      if (this.tryAssign(this.queue[i]!)) this.queue.splice(i, 1);
      else i++;
    }
  }

  private courier(id: string): Courier {
    const courier = this.couriers.get(id);
    if (!courier) throw new NotFoundError('Courier', id);
    return courier;
  }
}

// ---------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------

const asObject = (v: unknown) => (typeof v === 'object' && v !== null ? v : {}) as Record<string, unknown>;

export interface Deps {
  couriers?: Courier[];
  ids?: IdGenerator;
  strategy?: CourierSelectionStrategy;
}

export function createApp(deps: Deps = {}): Router {
  const service = new DispatchService(
    deps.couriers ?? seedCouriers(),
    deps.strategy ?? new NearestCourierStrategy(),
    deps.ids ?? randomId,
  );

  return new Router()
    .put('/couriers/:id/location', (req) => {
      if (!isValidCoordinates(req.body)) throw new ValidationError('Body must be { lat, lon } with valid ranges');
      const { lat, lon } = req.body;
      return ok(service.updateLocation(req.params.id!, { lat, lon }));
    })
    .put('/couriers/:id/status', (req) => {
      const { status } = asObject(req.body);
      if (status !== 'available' && status !== 'offline') {
        throw new ValidationError("status must be 'available' or 'offline'");
      }
      return ok(service.setStatus(req.params.id!, status));
    })
    .post('/assignments', (req) => {
      const { orderId, pickup } = asObject(req.body);
      if (typeof orderId !== 'string' || orderId.trim() === '') throw new ValidationError('orderId is required');
      if (!isValidCoordinates(pickup)) throw new ValidationError('pickup must be { lat, lon }');
      const result = service.dispatch({ orderId, pickup: { lat: pickup.lat, lon: pickup.lon } });
      return result.status === 'assigned'
        ? created(result, `/orders/${orderId}/dispatch`)
        : accepted(result);
    })
    .post('/assignments/:id/complete', (req) => ok(service.complete(req.params.id!)))
    .get('/orders/:orderId/dispatch', (req) => ok(service.dispatchStatus(req.params.orderId!)));
}
