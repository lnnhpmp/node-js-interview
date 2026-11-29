/**
 * 🧱 EMPTY ON PURPOSE. Write the whole skeleton from memory in ≤ 5 minutes.
 * No imports allowed. Pretend this is the only file CodePair gives you.
 *
 * Required export (the tests and `npm run serve -- 00` use it):
 *
 *   export function createApp(): { handle(req: { method: string; url: string; body?: unknown }): Promise<{ status: number; body?: unknown }> }
 */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export class ValidationError extends HttpError {
  constructor(message: string) {
    super(400, 'validation_error', message);
  }
}

export class NotFoundError extends HttpError {
  constructor(message: string) {
    super(404, 'not_found_error', message);
  }
}

interface Request {
  params: Record<string, string>;
  query: Record<string, string>;
  body: unknown;
}

interface Response {
  status: number;
  body: unknown;
}
type Handler = (req: Request) => Response | Promise<Response>;

class App {
  private routes: { method: string; parts: string[]; handler: Handler }[] = [];

  get(path: string, handler: Handler) {
    this.routes.push({ method: 'GET', parts: path.split('/').filter(Boolean), handler });
    return this;
  }

  post(path: string, handler: Handler) {
    this.routes.push({ method: 'POST', parts: path.split('/').filter(Boolean), handler });
    return this;
  }

  async handle(input: { method: string; url: string; body?: unknown }): Promise<Response> {
    const url = new URL(input.url, 'http://x');
    // parse the url and drop empty strings
    const parts = url.pathname.split('/').filter(Boolean);
    try {
      for (const route of this.routes) {
        if (route.method !== input.method || route.parts.length !== parts.length) {
          continue;
        }
        const params: Record<string, string> = {};
        const matches = route.parts.every((p, i) => {
          if (p.startsWith(':'))
            return ((params[p.slice(1)] = decodeURIComponent(parts[i]!)), true);
          return p === parts[i];
        });
        if (matches) {
          return await route.handler({
            params,
            query: Object.fromEntries(url.searchParams),
            body: input.body,
          });
        }
      }
      throw new HttpError(404, 'route_not_found', `No route for ${input.method} ${url.pathname}`);
    } catch (err) {
      if (err instanceof HttpError) {
        return { status: err.status, body: { error: { code: err.code, message: err.message } } };
      }
      console.error(err);
      return {
        status: 500,
        body: { error: { code: 'internal_error', message: 'Something went wrong' } },
      };
    }
  }
}

interface Venue {
  id: string;
  name: string;
}

export function createApp(): {
  handle(req: {
    method: string;
    url: string;
    body?: unknown;
  }): Promise<{ status: number; body?: unknown }>;
} {
  const venues = new Map<string, Venue>();
  let nextId = 1;

  return new App()
    .post('/venues', (req) => {
      const body = req.body as { name?: unknown } | undefined;
      if (typeof body?.name !== 'string' || body?.name.trim() === '') {
        throw new ValidationError('name must be non empty');
      }
      const venue = { id: String(nextId++), name: body.name.trim() };
      venues.set(venue.id, venue);
      return { status: 201, body: venue };
    })
    .get('/venues/:id', (req) => {
      const venue = venues.get(req.params.id!);
      if (!venue) {
        throw new NotFoundError(`Venue ${req.params.id} not found`);
      }
      return { status: 200, body: venue };
    });
}
