/**
 * 🧱 EMPTY ON PURPOSE. Write the whole skeleton from memory in ≤ 5 minutes.
 * No imports allowed. Pretend this is the only file CodePair gives you.
 *
 * Required export (the tests and `npm run serve -- 00` use it):
 *
 *   export function createApp(): { handle(req: { method: string; url: string; body?: unknown }): Promise<{ status: number; body?: unknown }> }
 */

export function createApp(): {
  handle(req: { method: string; url: string; body?: unknown }): Promise<{ status: number; body?: unknown }>;
} {
  throw new Error('Not implemented');
}
