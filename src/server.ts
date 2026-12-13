import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApiContext, handleApiRequest, type ApiContext } from './api/handler.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_STATIC_DIR = path.resolve(__dirname, '..', 'docs');

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

function serveStaticFile(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  staticDir: string,
): void {
  const url = new URL(req.url ?? '/', 'http://localhost');
  let reqPath = decodeURIComponent(url.pathname);
  if (reqPath === '/') reqPath = '/index.html';

  const resolvedPath = path.resolve(staticDir, `.${reqPath}`);
  if (!resolvedPath.startsWith(staticDir)) {
    res.statusCode = 403;
    res.end('Forbidden');
    return;
  }

  let filePath = resolvedPath;
  if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) {
    filePath = path.join(filePath, 'index.html');
  }

  if (!fs.existsSync(filePath)) {
    res.statusCode = 404;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: 'NOT_FOUND', message: 'Resource not found.' }));
    return;
  }

  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] ?? 'application/octet-stream';
  const cacheControl =
    ext === '.html'
      ? 'public, max-age=60, must-revalidate'
      : 'public, max-age=86400, immutable';

  res.statusCode = 200;
  res.setHeader('Content-Type', contentType);
  res.setHeader('Cache-Control', cacheControl);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  fs.createReadStream(filePath).pipe(res);
}

export function createAppServer(options: {
  context?: ApiContext;
  staticDir?: string;
} = {}): { server: http.Server; context: ApiContext } {
  const context = options.context ?? createApiContext();
  const staticDir = options.staticDir ?? DEFAULT_STATIC_DIR;

  const server = http.createServer(async (req, res) => {
    try {
      const handled = await handleApiRequest(req, res, context);
      if (!handled) {
        serveStaticFile(req, res, staticDir);
      }
    } catch (err) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(
        JSON.stringify({
          error: 'INTERNAL_SERVER_ERROR',
          message: err instanceof Error ? err.message : 'Unexpected error',
        }),
      );
    }
  });

  return { server, context };
}

// Start server when executed directly
const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isMain) {
  const port = Number(process.env.PORT ?? 3000);
  const host = process.env.HOST ?? '0.0.0.0';
  const { server, context } = createAppServer();
  server.listen(port, host, () => {
    console.log(
      `[Tailwind-to-JSON API] Running on http://${host}:${port} | Payout USDC: ${context.payoutAddress}`,
    );
  });
}
