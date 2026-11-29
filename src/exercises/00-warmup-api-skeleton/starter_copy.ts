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

export function createApp(): {
  handle(req: {
    method: string;
    url: string;
    body?: unknown;
  }): Promise<{ status: number; body?: unknown }>;
} {
  throw new Error('Not implemented');
}
