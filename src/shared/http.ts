/**
 * A tiny, framework-free HTTP layer.
 *
 * Exercises register routes on a `Router` and tests call `router.handle(...)`
 * directly, with no sockets and no ports. `src/shared/server.ts` puts the same router
 * behind a real `node:http` server so you can poke it with curl.
 *
 * In the interview you will NOT have this file. Exercise 00 is drilling a
 * minimal version from memory in under 5 minutes.
 */

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export interface ApiRequest {
  method: HttpMethod;
  /** Path without the query string, e.g. `/orders/42` */
  path: string;
  /** Path params from the route pattern, e.g. `{ id: '42' }` for `/orders/:id` */
  params: Record<string, string>;
  query: Record<string, string | undefined>;
  /** Lower-cased header names */
  headers: Record<string, string | undefined>;
  body: unknown;
}

export interface ApiResponse<T = unknown> {
  status: number;
  body?: T;
  headers?: Record<string, string>;
}

/** What a caller (test or node:http adapter) passes to `router.handle`. */
export interface IncomingRequest {
  method: HttpMethod;
  /** May include a query string: `/menu?limit=10` */
  url: string;
  headers?: Record<string, string | undefined>;
  body?: unknown;
}

export type Handler = (req: ApiRequest) => ApiResponse | Promise<ApiResponse>;
export type Next = () => Promise<ApiResponse>;
export type Middleware = (req: ApiRequest, next: Next) => Promise<ApiResponse>;

// ---------------------------------------------------------------------------
// Errors: throw these from anywhere and the router maps them to responses.
// ---------------------------------------------------------------------------

export interface ErrorBody {
  error: { code: string; message: string; details?: unknown };
}

export class HttpError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = new.target.name;
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export class ValidationError extends HttpError {
  constructor(message: string, details?: unknown) {
    super(400, 'validation_error', message, details);
  }
}

export class NotFoundError extends HttpError {
  constructor(resource: string, id?: string) {
    super(404, 'not_found', id ? `${resource} '${id}' not found` : `${resource} not found`);
  }
}

export class ConflictError extends HttpError {
  constructor(code: string, message: string, details?: unknown) {
    super(409, code, message, details);
  }
}

export class UnprocessableError extends HttpError {
  constructor(code: string, message: string, details?: unknown) {
    super(422, code, message, details);
  }
}

export class ServiceUnavailableError extends HttpError {
  constructor(message = 'Service temporarily unavailable', details?: unknown) {
    super(503, 'service_unavailable', message, details);
  }
}

export function errorResponse(err: unknown): ApiResponse<ErrorBody> {
  if (err instanceof HttpError) {
    const body: ErrorBody = { error: { code: err.code, message: err.message } };
    if (err.details !== undefined) body.error.details = err.details;
    return { status: err.status, body };
  }
  // Never leak internals (stack traces, SQL, upstream messages) to clients.
  console.error('[unhandled]', err);
  return {
    status: 500,
    body: { error: { code: 'internal_error', message: 'Something went wrong' } },
  };
}

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------

interface Route {
  method: HttpMethod;
  segments: string[];
  handler: Handler;
}

export class Router {
  private readonly routes: Route[] = [];
  private readonly middlewares: Middleware[] = [];

  use(middleware: Middleware): this {
    this.middlewares.push(middleware);
    return this;
  }

  get(path: string, handler: Handler): this {
    return this.add('GET', path, handler);
  }
  post(path: string, handler: Handler): this {
    return this.add('POST', path, handler);
  }
  put(path: string, handler: Handler): this {
    return this.add('PUT', path, handler);
  }
  patch(path: string, handler: Handler): this {
    return this.add('PATCH', path, handler);
  }
  delete(path: string, handler: Handler): this {
    return this.add('DELETE', path, handler);
  }

  async handle(incoming: IncomingRequest): Promise<ApiResponse> {
    const url = new URL(incoming.url, 'http://internal');
    const path = url.pathname;

    const query: Record<string, string | undefined> = {};
    for (const [key, value] of url.searchParams) query[key] = value;

    const headers: Record<string, string | undefined> = {};
    for (const [key, value] of Object.entries(incoming.headers ?? {})) {
      headers[key.toLowerCase()] = value;
    }

    const req: ApiRequest = {
      method: incoming.method,
      path,
      params: {},
      query,
      headers,
      body: incoming.body,
    };

    const final: Next = async () => {
      const match = this.match(req.method, path);
      if (match === 'method_not_allowed') {
        throw new HttpError(405, 'method_not_allowed', `${req.method} not allowed on ${path}`);
      }
      if (!match) throw new HttpError(404, 'route_not_found', `No route for ${req.method} ${path}`);
      req.params = match.params;
      return match.route.handler(req);
    };

    // Compose middlewares right-to-left: use(a), use(b) => a(b(handler)).
    const chain = this.middlewares.reduceRight<Next>(
      (next, middleware) => () => middleware(req, next),
      final,
    );

    try {
      return await chain();
    } catch (err) {
      return errorResponse(err);
    }
  }

  private add(method: HttpMethod, path: string, handler: Handler): this {
    this.routes.push({ method, segments: split(path), handler });
    return this;
  }

  private match(
    method: HttpMethod,
    path: string,
  ): { route: Route; params: Record<string, string> } | 'method_not_allowed' | null {
    const parts = split(path);
    let pathMatched = false;
    for (const route of this.routes) {
      const params = matchSegments(route.segments, parts);
      if (!params) continue;
      if (route.method === method) return { route, params };
      pathMatched = true;
    }
    return pathMatched ? 'method_not_allowed' : null;
  }
}

function split(path: string): string[] {
  return path.split('/').filter(Boolean);
}

function matchSegments(pattern: string[], parts: string[]): Record<string, string> | null {
  if (pattern.length !== parts.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < pattern.length; i++) {
    const p = pattern[i]!;
    const v = parts[i]!;
    if (p.startsWith(':')) params[p.slice(1)] = decodeURIComponent(v);
    else if (p !== v) return null;
  }
  return params;
}

// ---------------------------------------------------------------------------
// Response helpers
// ---------------------------------------------------------------------------

export const ok = <T>(body: T): ApiResponse<T> => ({ status: 200, body });
export const created = <T>(body: T, location?: string): ApiResponse<T> =>
  location ? { status: 201, body, headers: { location } } : { status: 201, body };
export const accepted = <T>(body: T): ApiResponse<T> => ({ status: 202, body });
export const noContent = (): ApiResponse => ({ status: 204 });
