import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  buildEip681UsdcUri,
  getPayoutAddress,
  MIN_USDC_PAYMENT,
  PRICING_TIERS,
  SUPPORTED_CHAINS,
} from '../billing/config.js';
import { ApiKeyStore } from '../billing/keyStore.js';
import { verifyUsdcTransaction, type VerifyOptions } from '../billing/usdcVerifier.js';
import {
  deterministicHash,
  ENGINE_NAME,
  ENGINE_VERSION,
  transformTailwindToJson,
} from '../parser/transformer.js';
import type { OutputFormat, SupportedChainId, TransformOptions, UsdcVerificationResult } from '../types.js';
import { BoundedTransformCache } from './cache.js';
import { buildOpenApiSpec } from './openapi.js';

const MAX_BODY_BYTES = 200 * 1024; // 200KB
const VALID_FORMATS = new Set<OutputFormat>(['full', 'tokens', 'dtcg', 'schema']);

export interface ApiContext {
  keyStore: ApiKeyStore;
  cache: BoundedTransformCache;
  payoutAddress: string;
  startedAtMs: number;
  verifyUsdcFn?: (
    chain: SupportedChainId,
    txHash: string,
    opts?: VerifyOptions,
  ) => Promise<UsdcVerificationResult>;
}

export function createApiContext(overrides: Partial<ApiContext> = {}): ApiContext {
  return {
    keyStore: overrides.keyStore ?? new ApiKeyStore({ storePath: process.env.KEY_STORE_PATH }),
    cache: overrides.cache ?? new BoundedTransformCache(500),
    payoutAddress: overrides.payoutAddress ?? getPayoutAddress(),
    startedAtMs: overrides.startedAtMs ?? Date.now(),
    verifyUsdcFn: overrides.verifyUsdcFn ?? verifyUsdcTransaction,
  };
}

type MaybeParsedRequest = IncomingMessage & { body?: unknown };

function setStandardHeaders(res: ServerResponse): void {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-API-Key, Authorization, If-None-Match');
  res.setHeader('Access-Control-Expose-Headers', 'ETag, X-Cache, X-Credits-Remaining, X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Reset');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
}

function sendJson(
  res: ServerResponse,
  statusCode: number,
  body: unknown,
  extraHeaders: Record<string, string> = {},
): void {
  setStandardHeaders(res);
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  for (const [k, v] of Object.entries(extraHeaders)) {
    res.setHeader(k, v);
  }
  res.statusCode = statusCode;
  res.end(JSON.stringify(body, null, 2));
}

function getClientIp(req: IncomingMessage): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) {
    return fwd.split(',')[0].trim();
  }
  const realIp = req.headers['x-real-ip'];
  if (typeof realIp === 'string' && realIp.trim()) {
    return realIp.trim();
  }
  return req.socket?.remoteAddress ?? '127.0.0.1';
}

function extractApiKey(req: IncomingMessage): string | null {
  const headerKey = req.headers['x-api-key'];
  if (typeof headerKey === 'string' && headerKey.trim()) {
    return headerKey.trim();
  }
  const auth = req.headers.authorization;
  if (typeof auth === 'string' && auth.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim();
  }
  return null;
}

async function readJsonBody(req: MaybeParsedRequest): Promise<Record<string, unknown>> {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
    return req.body as Record<string, unknown>;
  }
  if (typeof req.body === 'string') {
    return JSON.parse(req.body) as Record<string, unknown>;
  }

  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;

    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(new Error('PAYLOAD_TOO_LARGE'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(raw);
        if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
          reject(new Error('INVALID_JSON_OBJECT'));
          return;
        }
        resolve(parsed as Record<string, unknown>);
      } catch {
        reject(new Error('INVALID_JSON'));
      }
    });

    req.on('error', (err) => reject(err));
  });
}

function authorizeTransformRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: ApiContext,
): { allowed: true; mode: 'paid' | 'free'; extraHeaders: Record<string, string> } | { allowed: false } {
  const apiKey = extractApiKey(req);

  if (apiKey) {
    const consumed = ctx.keyStore.consumeCredit(apiKey);
    if (!consumed.ok) {
      const status = consumed.code === 'EXHAUSTED' ? 402 : 401;
      sendJson(res, status, {
        error: consumed.code,
        message: consumed.reason,
        pricingEndpoint: '/api/v1/pricing',
        payoutAddress: ctx.payoutAddress,
      });
      return { allowed: false };
    }
    return {
      allowed: true,
      mode: 'paid',
      extraHeaders: {
        'X-Auth-Mode': 'api-key',
        'X-Credits-Remaining': String(consumed.record.creditsRemaining),
      },
    };
  }

  const rl = ctx.keyStore.checkFreeTierRateLimit(getClientIp(req));
  const rlHeaders = {
    'X-Auth-Mode': 'free-tier',
    'X-RateLimit-Limit': String(rl.limit),
    'X-RateLimit-Remaining': String(rl.remaining),
    'X-RateLimit-Reset': String(rl.resetAtEpochSec),
  };

  if (!rl.allowed) {
    sendJson(
      res,
      429,
      {
        error: 'RATE_LIMIT_EXCEEDED',
        message:
          'Free tier hourly limit (25 req/hr) reached. Mint a pay-per-request API key via micro-USDC on Base/Polygon.',
        pricingEndpoint: '/api/v1/pricing',
        payoutAddress: ctx.payoutAddress,
      },
      rlHeaders,
    );
    return { allowed: false };
  }

  return { allowed: true, mode: 'free', extraHeaders: rlHeaders };
}

export async function handleApiRequest(
  req: MaybeParsedRequest,
  res: ServerResponse,
  ctx: ApiContext,
): Promise<boolean> {
  const host = req.headers.host ?? 'localhost:3000';
  const proto = req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http';
  const url = new URL(req.url ?? '/', `${proto}://${host}`);
  const pathname = url.pathname.replace(/\/+$/, '') || '/';

  if (!pathname.startsWith('/api/')) {
    return false;
  }

  if (req.method === 'OPTIONS') {
    setStandardHeaders(res);
    res.statusCode = 204;
    res.end();
    return true;
  }

  // GET /api/v1/health
  if (pathname === '/api/v1/health' && req.method === 'GET') {
    sendJson(
      res,
      200,
      {
        status: 'ok',
        engine: ENGINE_NAME,
        version: ENGINE_VERSION,
        uptimeSec: Math.floor((Date.now() - ctx.startedAtMs) / 1000),
        cache: ctx.cache.stats(),
        billing: {
          mode: 'non-custodial-usdc',
          payoutAddress: ctx.payoutAddress,
          supportedChains: Object.keys(SUPPORTED_CHAINS),
          ...ctx.keyStore.getStats(),
        },
      },
      { 'Cache-Control': 'no-store' },
    );
    return true;
  }

  // GET /api/v1/openapi.json
  if (pathname === '/api/v1/openapi.json' && req.method === 'GET') {
    sendJson(res, 200, buildOpenApiSpec(`${proto}://${host}`), {
      'Cache-Control': 'public, max-age=3600, s-maxage=86400',
    });
    return true;
  }

  // GET /api/v1/pricing
  if (pathname === '/api/v1/pricing' && req.method === 'GET') {
    const chains = Object.values(SUPPORTED_CHAINS).map((c) => ({
      ...c,
      paymentUris: {
        micro: buildEip681UsdcUri(c.id, 0.5, ctx.payoutAddress),
        pro: buildEip681UsdcUri(c.id, 2.0, ctx.payoutAddress),
        scale: buildEip681UsdcUri(c.id, 5.0, ctx.payoutAddress),
      },
    }));

    sendJson(
      res,
      200,
      {
        currency: 'USDC',
        custodyModel: 'non-custodial (direct on-chain ERC-20 Transfer verification)',
        payoutAddress: ctx.payoutAddress,
        minUsdcPayment: MIN_USDC_PAYMENT,
        tiers: PRICING_TIERS,
        chains,
        howToClaim: {
          step1: `Send USDC (>= ${MIN_USDC_PAYMENT} USDC) on Base, Polygon, Arbitrum, Optimism, or Ethereum to ${ctx.payoutAddress}`,
          step2: 'Copy your transaction hash (0x...)',
          step3: 'POST /api/v1/keys/claim with { "chain": "base", "txHash": "0x..." } to receive your API key immediately.',
        },
      },
      { 'Cache-Control': 'public, max-age=300, s-maxage=3600' },
    );
    return true;
  }

  // GET /api/v1/keys/status
  if (pathname === '/api/v1/keys/status' && req.method === 'GET') {
    const apiKey = extractApiKey(req);
    if (!apiKey) {
      sendJson(res, 401, {
        error: 'MISSING_API_KEY',
        message: 'Provide your API key in the X-API-Key header.',
      });
      return true;
    }
    const status = ctx.keyStore.getKeyStatus(apiKey);
    if (!status) {
      sendJson(res, 401, {
        error: 'INVALID_API_KEY',
        message: 'API key not recognized.',
      });
      return true;
    }
    sendJson(res, 200, { active: status.creditsRemaining > 0, ...status }, { 'Cache-Control': 'no-store' });
    return true;
  }

  // POST /api/v1/keys/claim
  if (pathname === '/api/v1/keys/claim' && req.method === 'POST') {
    let body: Record<string, unknown>;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      const code = err instanceof Error ? err.message : 'INVALID_JSON';
      sendJson(res, code === 'PAYLOAD_TOO_LARGE' ? 413 : 400, {
        error: code,
        message: 'Request body must be a valid JSON object.',
      });
      return true;
    }

    const chain = String(body.chain ?? '').trim().toLowerCase() as SupportedChainId;
    const txHash = String(body.txHash ?? '').trim();

    if (!(chain in SUPPORTED_CHAINS)) {
      sendJson(res, 400, {
        error: 'UNSUPPORTED_CHAIN',
        message: `Supported chains: ${Object.keys(SUPPORTED_CHAINS).join(', ')}.`,
      });
      return true;
    }

    if (!/^0x[a-fA-F0-9]{64}$/.test(txHash)) {
      sendJson(res, 400, {
        error: 'INVALID_TX_HASH',
        message: 'txHash must be a valid 66-character 0x-prefixed hex transaction hash.',
      });
      return true;
    }

    if (ctx.keyStore.isTxRedeemed(chain, txHash)) {
      sendJson(res, 409, {
        error: 'TX_ALREADY_REDEEMED',
        message: 'This transaction hash has already been redeemed for an API key.',
      });
      return true;
    }

    const verifyFn = ctx.verifyUsdcFn ?? verifyUsdcTransaction;
    const verification = await verifyFn(chain, txHash, {
      payoutAddress: ctx.payoutAddress,
      minAmountUsdc: MIN_USDC_PAYMENT,
    });

    if (!verification.verified || !verification.amountUsdc) {
      sendJson(res, 402, {
        error: 'PAYMENT_NOT_VERIFIED',
        message: verification.reason ?? 'Could not verify USDC transfer.',
        verification,
      });
      return true;
    }

    const issued = ctx.keyStore.issueKeyForVerifiedPayment({
      chain,
      txHash,
      payerAddress: verification.payerAddress ?? 'unknown',
      amountUsdc: verification.amountUsdc,
    });

    if (!issued.ok) {
      sendJson(res, 409, { error: 'ISSUE_FAILED', message: issued.reason });
      return true;
    }

    sendJson(
      res,
      201,
      {
        message: 'USDC payment verified on-chain. Store your API key securely; it is shown only once.',
        apiKey: issued.record.apiKey,
        tier: issued.record.tier,
        creditsTotal: issued.record.creditsTotal,
        creditsRemaining: issued.record.creditsRemaining,
        verification,
      },
      { 'Cache-Control': 'no-store' },
    );
    return true;
  }

  // GET or POST /api/v1/transform
  if (pathname === '/api/v1/transform' && (req.method === 'POST' || req.method === 'GET')) {
    let html = '';
    let options: TransformOptions = {};

    if (req.method === 'GET') {
      html = url.searchParams.get('html') ?? '';
      const fmt = url.searchParams.get('format') as OutputFormat | null;
      if (fmt && !VALID_FORMATS.has(fmt)) {
        sendJson(res, 400, {
          error: 'INVALID_FORMAT',
          message: 'format must be one of: full, tokens, dtcg, schema.',
        });
        return true;
      }
      options = {
        format: fmt ?? 'full',
        includeAst: url.searchParams.get('includeAst') !== 'false',
        includeCssVariables: url.searchParams.get('includeCssVariables') !== 'false',
        schemaTitle: url.searchParams.get('schemaTitle') ?? undefined,
      };
    } else {
      let body: Record<string, unknown>;
      try {
        body = await readJsonBody(req);
      } catch (err) {
        const code = err instanceof Error ? err.message : 'INVALID_JSON';
        sendJson(res, code === 'PAYLOAD_TOO_LARGE' ? 413 : 400, {
          error: code,
          message: 'Request body must be a valid JSON object (max 200KB).',
        });
        return true;
      }

      html = typeof body.html === 'string' ? body.html : '';
      const fmt = (body.format as OutputFormat | undefined) ?? 'full';
      if (!VALID_FORMATS.has(fmt)) {
        sendJson(res, 400, {
          error: 'INVALID_FORMAT',
          message: 'format must be one of: full, tokens, dtcg, schema.',
        });
        return true;
      }
      options = {
        format: fmt,
        includeAst: typeof body.includeAst === 'boolean' ? body.includeAst : undefined,
        includeCssVariables:
          typeof body.includeCssVariables === 'boolean' ? body.includeCssVariables : undefined,
        includeUnrecognized:
          typeof body.includeUnrecognized === 'boolean' ? body.includeUnrecognized : undefined,
        schemaTitle: typeof body.schemaTitle === 'string' ? body.schemaTitle : undefined,
      };
    }

    if (!html.trim()) {
      sendJson(res, 400, {
        error: 'MISSING_HTML',
        message: 'Provide a non-empty "html" string containing HTML/JSX or Tailwind classes.',
      });
      return true;
    }

    if (html.length > MAX_BODY_BYTES) {
      sendJson(res, 413, {
        error: 'SNIPPET_TOO_LARGE',
        message: `Snippet exceeds maximum allowed length of ${MAX_BODY_BYTES} characters.`,
      });
      return true;
    }

    const auth = authorizeTransformRequest(req, res, ctx);
    if (!auth.allowed) return true;

    const cacheKey = deterministicHash(JSON.stringify({ html, options }));
    const etag = `"twjson-${cacheKey}"`;

    if (req.method === 'GET' && req.headers['if-none-match'] === etag) {
      setStandardHeaders(res);
      res.setHeader('ETag', etag);
      res.setHeader('Cache-Control', 'public, max-age=300, s-maxage=31536000, stale-while-revalidate=86400');
      res.setHeader('X-Cache', 'HIT-304');
      for (const [k, v] of Object.entries(auth.extraHeaders)) {
        res.setHeader(k, v);
      }
      res.statusCode = 304;
      res.end();
      return true;
    }

    const cached = ctx.cache.get(cacheKey);
    const result = cached ?? transformTailwindToJson(html, options);
    if (!cached) {
      ctx.cache.set(cacheKey, result);
    }

    const cacheControl =
      req.method === 'GET'
        ? 'public, max-age=300, s-maxage=31536000, stale-while-revalidate=86400'
        : 'private, max-age=60';

    sendJson(res, 200, result, {
      ...auth.extraHeaders,
      ETag: etag,
      'Cache-Control': cacheControl,
      'X-Cache': cached ? 'HIT' : 'MISS',
    });
    return true;
  }

  sendJson(res, 404, {
    error: 'NOT_FOUND',
    message: `Unknown API route: ${req.method} ${pathname}`,
    docs: '/api/v1/openapi.json',
  });
  return true;
}
