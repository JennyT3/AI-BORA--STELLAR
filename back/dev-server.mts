import { readdir } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { parse } from 'node:querystring';
import { fileURLToPath } from 'node:url';
import type { VercelRequest, VercelResponse } from '@vercel/node';

const require = createRequire(import.meta.url);
const router: typeof import('./api/[endpoint].js') = require('./api/[endpoint].ts');
const { applySecurityHeaders }: typeof import('./api/_lib/security.js') = require('./api/_lib/security.ts');

const HOST = '127.0.0.1';
const DEFAULT_PORT = 3001;
const MAX_BODY_BYTES = 1024 * 1024;
const apiDirectory = new URL('./api/', import.meta.url);

class RequestError extends Error {
  constructor(readonly statusCode: number, message: string) {
    super(message);
  }
}

function withResponseHelpers(response: ServerResponse) {
  return Object.assign(response, {
    status(statusCode: number) {
      response.statusCode = statusCode;
      return this;
    },
    json(data: unknown) {
      response.setHeader('Content-Type', 'application/json; charset=utf-8');
      response.end(JSON.stringify(data));
      return this;
    },
  });
}

async function readBody(request: IncomingMessage): Promise<unknown> {
  if (Number(request.headers['content-length']) > MAX_BODY_BYTES) {
    throw new RequestError(413, 'Request body exceeds 1 MiB');
  }

  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length;
    if (bytes > MAX_BODY_BYTES) throw new RequestError(413, 'Request body exceeds 1 MiB');
    chunks.push(chunk);
  }

  if (!bytes) return undefined;
  const body = Buffer.concat(chunks).toString('utf8');
  const contentType = request.headers['content-type']?.split(';')[0].trim().toLowerCase();
  if (contentType !== 'application/json') return body;

  try {
    return JSON.parse(body);
  } catch {
    throw new RequestError(400, 'Request body must be valid JSON');
  }
}

export async function createLocalApiServer() {
  const files = await readdir(apiDirectory, { withFileTypes: true });
  const routes = new Map(
    files.filter((entry) => entry.isFile() && /^[a-z][a-z0-9-]*\.ts$/.test(entry.name))
      .map((entry) => ['/api/' + entry.name.slice(0, -3), new URL(entry.name, apiDirectory)]),
  );

  return createServer({ headersTimeout: 10_000, requestTimeout: 30_000 }, async (request, rawResponse) => {
    const response = withResponseHelpers(rawResponse);
    applySecurityHeaders(response);

    try {
      const url = new URL(request.url || '/', 'http://' + HOST);
      const route = routes.get(url.pathname);
      if (!route && !router.isGroupedApiPath(url.pathname)) {
        response.status(404).json({ error: 'API route not found' });
        return;
      }

      const body = request.method === 'POST' ? await readBody(request) : undefined;
      const req: VercelRequest = Object.assign(request, {
        body,
        query: parse(url.search.slice(1)) as VercelRequest['query'],
        cookies: Object.create(null),
      });
      if (route) {
        const { default: handler } = await import(route.href);
        await handler(req, response);
      } else {
        await router.default(req, response as VercelResponse);
      }
      if (!response.writableEnded) response.status(500).json({ error: 'API handler did not complete the response' });
    } catch (error) {
      if (response.destroyed) return;
      if (response.headersSent) {
        response.destroy();
        return;
      }
      if (error instanceof RequestError) {
        if (error.statusCode === 413) response.setHeader('Connection', 'close');
        response.status(error.statusCode).json({ error: error.message });
        return;
      }
      console.error('[Local API] Request failed:', error);
      response.status(500).json({ error: 'Internal server error' });
    }
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.BACKEND_PORT ?? DEFAULT_PORT);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error('BACKEND_PORT must be an integer from 0 to 65535');
  }

  const server = await createLocalApiServer();
  server.listen(port, HOST, () => {
    const address = server.address();
    if (address && typeof address !== 'string') {
      console.log('Local API listening at http://' + HOST + ':' + address.port);
    }
  });
}
