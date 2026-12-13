import type { IncomingMessage, ServerResponse } from 'node:http';
import { createApiContext, handleApiRequest } from '../src/api/handler.js';

const ctx = createApiContext();

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const handled = await handleApiRequest(req, res, ctx);
  if (!handled) {
    res.statusCode = 404;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: 'NOT_FOUND', message: 'Route not found.' }));
  }
}
