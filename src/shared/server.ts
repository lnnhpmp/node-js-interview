import { createServer, type Server } from 'node:http';
import type { HttpMethod, Router } from './http.ts';

const METHODS: readonly string[] = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];

/** Put a Router behind a real node:http server (JSON in, JSON out). */
export function listen(router: Router, port = 3000): Server {
  const server = createServer(async (req, res) => {
    const send = (status: number, body?: unknown, headers: Record<string, string> = {}) => {
      res.writeHead(status, {
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...headers,
      });
      res.end(body === undefined ? undefined : JSON.stringify(body));
    };

    if (!req.method || !METHODS.includes(req.method)) {
      return send(405, { error: { code: 'method_not_allowed', message: 'Method not allowed' } });
    }

    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const raw = Buffer.concat(chunks).toString('utf8');

    let body: unknown;
    if (raw.length > 0) {
      try {
        body = JSON.parse(raw);
      } catch {
        return send(400, { error: { code: 'invalid_json', message: 'Body is not valid JSON' } });
      }
    }

    const headers: Record<string, string | undefined> = {};
    for (const [key, value] of Object.entries(req.headers)) {
      headers[key] = Array.isArray(value) ? value.join(', ') : value;
    }

    const response = await router.handle({
      method: req.method as HttpMethod,
      url: req.url ?? '/',
      headers,
      body,
    });
    send(response.status, response.body, response.headers);
  });

  server.listen(port, () => console.log(`Listening on http://localhost:${port}`));
  return server;
}
