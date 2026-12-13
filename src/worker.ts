import {
  buildEip681UsdcUri,
  calculateCreditsForUsdc,
  DEFAULT_PAYOUT_ADDRESS,
  FREE_TIER_LIMIT_PER_HOUR,
  MIN_USDC_PAYMENT,
  PRICING_TIERS,
  SUPPORTED_CHAINS,
} from './billing/config.js';
import { verifyUsdcTransaction, type VerifyOptions } from './billing/usdcVerifier.js';
import { BoundedTransformCache } from './api/cache.js';
import { buildOpenApiSpec } from './api/openapi.js';
import {
  deterministicHash,
  ENGINE_NAME,
  ENGINE_VERSION,
  transformTailwindToJson,
} from './parser/transformer.js';
import type {
  ApiKeyRecord,
  OutputFormat,
  SupportedChainId,
  TransformOptions,
  UsdcVerificationResult,
} from './types.js';

export interface WorkerKVNamespace {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
}

export interface WorkerAssetsFetcher {
  fetch(request: Request): Promise<Response>;
}

export interface WorkerEnv {
  PAYOUT_ADDRESS?: string;
  KEYS_KV?: WorkerKVNamespace;
  ASSETS?: WorkerAssetsFetcher;
}

export interface WorkerHandlerOptions {
  verifyUsdcFn?: (
    chain: SupportedChainId,
    txHash: string,
    opts?: VerifyOptions,
  ) => Promise<UsdcVerificationResult>;
  freeTierLimitPerHour?: number;
  maxCacheEntries?: number;
}

type StoredKeyRecord = Omit<ApiKeyRecord, 'apiKey'>;

const MAX_BODY_BYTES = 200 * 1024;
const VALID_FORMATS = new Set<OutputFormat>(['full', 'tokens', 'dtcg', 'schema']);

const BASE_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, X-API-Key, Authorization, If-None-Match',
  'Access-Control-Expose-Headers':
    'ETag, X-Cache, X-Credits-Remaining, X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Reset',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
};

function jsonResponse(
  status: number,
  body: unknown,
  extraHeaders: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body, null, 2), {
    status,
    headers: {
      ...BASE_HEADERS,
      'Content-Type': 'application/json; charset=utf-8',
      ...extraHeaders,
    },
  });
}

async function sha256Hex(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function generateApiKey(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  let binary = '';
  for (const b of bytes) {
    binary += String.fromCharCode(b);
  }
  const b64url = btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  return `twjson_live_${b64url}`;
}

function extractApiKey(req: Request): string | null {
  const headerKey = req.headers.get('x-api-key');
  if (headerKey && headerKey.trim()) return headerKey.trim();
  const auth = req.headers.get('authorization');
  if (auth && auth.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim();
  }
  return null;
}

function getClientIp(req: Request): string {
  const cfIp = req.headers.get('cf-connecting-ip');
  if (cfIp && cfIp.trim()) return cfIp.trim();
  const fwd = req.headers.get('x-forwarded-for');
  if (fwd && fwd.trim()) return fwd.split(',')[0].trim();
  const realIp = req.headers.get('x-real-ip');
  if (realIp && realIp.trim()) return realIp.trim();
  return '127.0.0.1';
}

async function readJsonObject(
  req: Request,
): Promise<{ ok: true; data: Record<string, unknown> } | { ok: false; status: number; code: string }> {
  const raw = await req.text();
  if (raw.length > MAX_BODY_BYTES) {
    return { ok: false, status: 413, code: 'PAYLOAD_TOO_LARGE' };
  }
  if (!raw.trim()) {
    return { ok: true, data: {} };
  }
  try {
    const parsed = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return { ok: false, status: 400, code: 'INVALID_JSON_OBJECT' };
    }
    return { ok: true, data: parsed as Record<string, unknown> };
  } catch {
    return { ok: false, status: 400, code: 'INVALID_JSON' };
  }
}

export function createWorkerHandler(options: WorkerHandlerOptions = {}) {
  const verifyUsdcFn = options.verifyUsdcFn ?? verifyUsdcTransaction;
  const freeTierLimit = options.freeTierLimitPerHour ?? FREE_TIER_LIMIT_PER_HOUR;
  const cache = new BoundedTransformCache(options.maxCacheEntries ?? 500);
  const startedAtMs = Date.now();

  // In-memory store (backed by Cloudflare KV when env.KEYS_KV is bound)
  const memKeys = new Map<string, StoredKeyRecord>();
  const memRedeemedTxs = new Map<string, string>();
  const freeTierBuckets = new Map<string, { count: number; windowStartMs: number }>();

  async function isTxRedeemed(
    chain: SupportedChainId,
    txHash: string,
    kv?: WorkerKVNamespace,
  ): Promise<boolean> {
    const txKey = `tx:${chain}:${txHash.trim().toLowerCase()}`;
    if (memRedeemedTxs.has(txKey)) return true;
    if (kv) {
      const existing = await kv.get(txKey);
      if (existing) {
        memRedeemedTxs.set(txKey, existing);
        return true;
      }
    }
    return false;
  }

  async function getKeyRecord(
    keyHash: string,
    kv?: WorkerKVNamespace,
  ): Promise<StoredKeyRecord | null> {
    const mem = memKeys.get(keyHash);
    if (mem) return { ...mem };
    if (kv) {
      const raw = await kv.get(`key:${keyHash}`);
      if (raw) {
        try {
          const parsed = JSON.parse(raw) as StoredKeyRecord;
          memKeys.set(keyHash, parsed);
          return { ...parsed };
        } catch {
          return null;
        }
      }
    }
    return null;
  }

  async function saveKeyRecord(record: StoredKeyRecord, kv?: WorkerKVNamespace): Promise<void> {
    memKeys.set(record.keyHash, record);
    if (kv) {
      await kv.put(`key:${record.keyHash}`, JSON.stringify(record));
    }
  }

  async function saveRedeemedTx(
    chain: SupportedChainId,
    txHash: string,
    keyHash: string,
    kv?: WorkerKVNamespace,
  ): Promise<void> {
    const txKey = `tx:${chain}:${txHash.trim().toLowerCase()}`;
    memRedeemedTxs.set(txKey, keyHash);
    if (kv) {
      await kv.put(txKey, keyHash);
    }
  }

  function checkFreeTierRateLimit(clientIp: string): {
    allowed: boolean;
    limit: number;
    remaining: number;
    resetAtEpochSec: number;
  } {
    const nowMs = Date.now();
    const windowMs = 60 * 60 * 1000;
    const bucket = freeTierBuckets.get(clientIp);
    if (!bucket || nowMs - bucket.windowStartMs >= windowMs) {
      freeTierBuckets.set(clientIp, { count: 1, windowStartMs: nowMs });
      return {
        allowed: true,
        limit: freeTierLimit,
        remaining: Math.max(0, freeTierLimit - 1),
        resetAtEpochSec: Math.ceil((nowMs + windowMs) / 1000),
      };
    }
    if (bucket.count >= freeTierLimit) {
      return {
        allowed: false,
        limit: freeTierLimit,
        remaining: 0,
        resetAtEpochSec: Math.ceil((bucket.windowStartMs + windowMs) / 1000),
      };
    }
    bucket.count += 1;
    return {
      allowed: true,
      limit: freeTierLimit,
      remaining: Math.max(0, freeTierLimit - bucket.count),
      resetAtEpochSec: Math.ceil((bucket.windowStartMs + windowMs) / 1000),
    };
  }

  return {
    async fetch(request: Request, env: WorkerEnv = {}): Promise<Response> {
      const url = new URL(request.url);
      const pathname = url.pathname.replace(/\/+$/, '') || '/';
      const payoutAddress = (env.PAYOUT_ADDRESS ?? DEFAULT_PAYOUT_ADDRESS).trim();

      if (!pathname.startsWith('/api/')) {
        if (env.ASSETS) {
          return env.ASSETS.fetch(request);
        }
        return jsonResponse(404, {
          error: 'NOT_FOUND',
          message: 'Static assets not attached. Use /api/v1/health or /api/v1/openapi.json.',
        });
      }

      if (request.method === 'OPTIONS') {
        return new Response(null, { status: 204, headers: BASE_HEADERS });
      }

      // GET /api/v1/health
      if (pathname === '/api/v1/health' && request.method === 'GET') {
        return jsonResponse(
          200,
          {
            status: 'ok',
            runtime: 'cloudflare-workers-edge',
            engine: ENGINE_NAME,
            version: ENGINE_VERSION,
            uptimeSec: Math.floor((Date.now() - startedAtMs) / 1000),
            cache: cache.stats(),
            billing: {
              mode: 'non-custodial-usdc',
              persistence: env.KEYS_KV ? 'cloudflare-kv' : 'edge-memory',
              payoutAddress,
              supportedChains: Object.keys(SUPPORTED_CHAINS),
              totalKeysIssued: memKeys.size,
              totalRedeemedTxs: memRedeemedTxs.size,
            },
          },
          { 'Cache-Control': 'no-store' },
        );
      }

      // GET /api/v1/openapi.json
      if (pathname === '/api/v1/openapi.json' && request.method === 'GET') {
        return jsonResponse(200, buildOpenApiSpec(url.origin), {
          'Cache-Control': 'public, max-age=3600, s-maxage=86400',
        });
      }

      // GET /api/v1/pricing
      if (pathname === '/api/v1/pricing' && request.method === 'GET') {
        const chains = Object.values(SUPPORTED_CHAINS).map((c) => ({
          ...c,
          paymentUris: {
            micro: buildEip681UsdcUri(c.id, 0.5, payoutAddress),
            pro: buildEip681UsdcUri(c.id, 2.0, payoutAddress),
            scale: buildEip681UsdcUri(c.id, 5.0, payoutAddress),
          },
        }));

        return jsonResponse(
          200,
          {
            currency: 'USDC',
            custodyModel: 'non-custodial (direct on-chain ERC-20 Transfer verification)',
            payoutAddress,
            minUsdcPayment: MIN_USDC_PAYMENT,
            tiers: PRICING_TIERS,
            chains,
            howToClaim: {
              step1: `Send USDC (>= ${MIN_USDC_PAYMENT} USDC) on Base, Polygon, Arbitrum, Optimism, or Ethereum to ${payoutAddress}`,
              step2: 'Copy your transaction hash (0x...)',
              step3:
                'POST /api/v1/keys/claim with { "chain": "base", "txHash": "0x..." } to receive your API key immediately.',
            },
          },
          { 'Cache-Control': 'public, max-age=300, s-maxage=3600' },
        );
      }

      // GET /api/v1/keys/status
      if (pathname === '/api/v1/keys/status' && request.method === 'GET') {
        const apiKey = extractApiKey(request);
        if (!apiKey) {
          return jsonResponse(401, {
            error: 'MISSING_API_KEY',
            message: 'Provide your API key in the X-API-Key header.',
          });
        }
        const keyHash = await sha256Hex(apiKey);
        const record = await getKeyRecord(keyHash, env.KEYS_KV);
        if (!record) {
          return jsonResponse(401, {
            error: 'INVALID_API_KEY',
            message: 'API key not recognized.',
          });
        }
        return jsonResponse(
          200,
          { active: record.creditsRemaining > 0, ...record },
          { 'Cache-Control': 'no-store' },
        );
      }

      // POST /api/v1/keys/claim
      if (pathname === '/api/v1/keys/claim' && request.method === 'POST') {
        const parsedBody = await readJsonObject(request);
        if (!parsedBody.ok) {
          return jsonResponse(parsedBody.status, {
            error: parsedBody.code,
            message: 'Request body must be a valid JSON object.',
          });
        }

        const chain = String(parsedBody.data.chain ?? '').trim().toLowerCase() as SupportedChainId;
        const txHash = String(parsedBody.data.txHash ?? '').trim();

        if (!(chain in SUPPORTED_CHAINS)) {
          return jsonResponse(400, {
            error: 'UNSUPPORTED_CHAIN',
            message: `Supported chains: ${Object.keys(SUPPORTED_CHAINS).join(', ')}.`,
          });
        }

        if (!/^0x[a-fA-F0-9]{64}$/.test(txHash)) {
          return jsonResponse(400, {
            error: 'INVALID_TX_HASH',
            message: 'txHash must be a valid 66-character 0x-prefixed hex transaction hash.',
          });
        }

        if (await isTxRedeemed(chain, txHash, env.KEYS_KV)) {
          return jsonResponse(409, {
            error: 'TX_ALREADY_REDEEMED',
            message: 'This transaction hash has already been redeemed for an API key.',
          });
        }

        const verification = await verifyUsdcFn(chain, txHash, {
          payoutAddress,
          minAmountUsdc: MIN_USDC_PAYMENT,
        });

        if (!verification.verified || !verification.amountUsdc) {
          return jsonResponse(402, {
            error: 'PAYMENT_NOT_VERIFIED',
            message: verification.reason ?? 'Could not verify USDC transfer.',
            verification,
          });
        }

        const { tier, credits } = calculateCreditsForUsdc(verification.amountUsdc);
        if (credits <= 0) {
          return jsonResponse(402, {
            error: 'PAYMENT_TOO_SMALL',
            message: 'Verified USDC amount is below the minimum required for API credits.',
          });
        }

        const apiKey = generateApiKey();
        const keyHash = await sha256Hex(apiKey);
        const record: StoredKeyRecord = {
          keyHash,
          tier,
          creditsTotal: credits,
          creditsRemaining: credits,
          requestsUsed: 0,
          chain,
          txHash: txHash.toLowerCase(),
          payerAddress: (verification.payerAddress ?? 'unknown').toLowerCase(),
          amountUsdc: verification.amountUsdc,
          createdAt: new Date().toISOString(),
        };

        await saveKeyRecord(record, env.KEYS_KV);
        await saveRedeemedTx(chain, txHash, keyHash, env.KEYS_KV);

        return jsonResponse(
          201,
          {
            message:
              'USDC payment verified on-chain. Store your API key securely; it is shown only once.',
            apiKey,
            tier: record.tier,
            creditsTotal: record.creditsTotal,
            creditsRemaining: record.creditsRemaining,
            verification,
          },
          { 'Cache-Control': 'no-store' },
        );
      }

      // GET or POST /api/v1/transform
      if (pathname === '/api/v1/transform' && (request.method === 'POST' || request.method === 'GET')) {
        let html = '';
        let transformOptions: TransformOptions = {};

        if (request.method === 'GET') {
          html = url.searchParams.get('html') ?? '';
          const fmt = url.searchParams.get('format') as OutputFormat | null;
          if (fmt && !VALID_FORMATS.has(fmt)) {
            return jsonResponse(400, {
              error: 'INVALID_FORMAT',
              message: 'format must be one of: full, tokens, dtcg, schema.',
            });
          }
          transformOptions = {
            format: fmt ?? 'full',
            includeAst: url.searchParams.get('includeAst') !== 'false',
            includeCssVariables: url.searchParams.get('includeCssVariables') !== 'false',
            schemaTitle: url.searchParams.get('schemaTitle') ?? undefined,
          };
        } else {
          const parsedBody = await readJsonObject(request);
          if (!parsedBody.ok) {
            return jsonResponse(parsedBody.status, {
              error: parsedBody.code,
              message: 'Request body must be a valid JSON object (max 200KB).',
            });
          }

          html = typeof parsedBody.data.html === 'string' ? parsedBody.data.html : '';
          const fmt = (parsedBody.data.format as OutputFormat | undefined) ?? 'full';
          if (!VALID_FORMATS.has(fmt)) {
            return jsonResponse(400, {
              error: 'INVALID_FORMAT',
              message: 'format must be one of: full, tokens, dtcg, schema.',
            });
          }
          transformOptions = {
            format: fmt,
            includeAst:
              typeof parsedBody.data.includeAst === 'boolean'
                ? parsedBody.data.includeAst
                : undefined,
            includeCssVariables:
              typeof parsedBody.data.includeCssVariables === 'boolean'
                ? parsedBody.data.includeCssVariables
                : undefined,
            includeUnrecognized:
              typeof parsedBody.data.includeUnrecognized === 'boolean'
                ? parsedBody.data.includeUnrecognized
                : undefined,
            schemaTitle:
              typeof parsedBody.data.schemaTitle === 'string'
                ? parsedBody.data.schemaTitle
                : undefined,
          };
        }

        if (!html.trim()) {
          return jsonResponse(400, {
            error: 'MISSING_HTML',
            message: 'Provide a non-empty "html" string containing HTML/JSX or Tailwind classes.',
          });
        }

        if (html.length > MAX_BODY_BYTES) {
          return jsonResponse(413, {
            error: 'SNIPPET_TOO_LARGE',
            message: `Snippet exceeds maximum allowed length of ${MAX_BODY_BYTES} characters.`,
          });
        }

        // Auth / Metering
        const apiKey = extractApiKey(request);
        let authHeaders: Record<string, string>;

        if (apiKey) {
          const keyHash = await sha256Hex(apiKey);
          const record = await getKeyRecord(keyHash, env.KEYS_KV);
          if (!record) {
            return jsonResponse(401, {
              error: 'INVALID_KEY',
              message: 'API key not found or invalid.',
              pricingEndpoint: '/api/v1/pricing',
              payoutAddress,
            });
          }
          if (record.creditsRemaining <= 0) {
            return jsonResponse(402, {
              error: 'EXHAUSTED',
              message: 'API key credit balance exhausted. Send micro-USDC to mint a fresh key.',
              pricingEndpoint: '/api/v1/pricing',
              payoutAddress,
            });
          }
          record.creditsRemaining -= 1;
          record.requestsUsed += 1;
          record.lastUsedAt = new Date().toISOString();
          await saveKeyRecord(record, env.KEYS_KV);
          authHeaders = {
            'X-Auth-Mode': 'api-key',
            'X-Credits-Remaining': String(record.creditsRemaining),
          };
        } else {
          const rl = checkFreeTierRateLimit(getClientIp(request));
          authHeaders = {
            'X-Auth-Mode': 'free-tier',
            'X-RateLimit-Limit': String(rl.limit),
            'X-RateLimit-Remaining': String(rl.remaining),
            'X-RateLimit-Reset': String(rl.resetAtEpochSec),
          };
          if (!rl.allowed) {
            return jsonResponse(
              429,
              {
                error: 'RATE_LIMIT_EXCEEDED',
                message:
                  'Free tier hourly limit (25 req/hr) reached. Mint a pay-per-request API key via micro-USDC on Base/Polygon.',
                pricingEndpoint: '/api/v1/pricing',
                payoutAddress,
              },
              authHeaders,
            );
          }
        }

        const cacheKey = deterministicHash(JSON.stringify({ html, options: transformOptions }));
        const etag = `"twjson-${cacheKey}"`;

        if (request.method === 'GET' && request.headers.get('if-none-match') === etag) {
          return new Response(null, {
            status: 304,
            headers: {
              ...BASE_HEADERS,
              ...authHeaders,
              ETag: etag,
              'Cache-Control':
                'public, max-age=300, s-maxage=31536000, stale-while-revalidate=86400',
              'X-Cache': 'HIT-304',
            },
          });
        }

        const cached = cache.get(cacheKey);
        const result = cached ?? transformTailwindToJson(html, transformOptions);
        if (!cached) {
          cache.set(cacheKey, result);
        }

        const cacheControl =
          request.method === 'GET'
            ? 'public, max-age=300, s-maxage=31536000, stale-while-revalidate=86400'
            : 'private, max-age=60';

        return jsonResponse(200, result, {
          ...authHeaders,
          ETag: etag,
          'Cache-Control': cacheControl,
          'X-Cache': cached ? 'HIT' : 'MISS',
        });
      }

      return jsonResponse(404, {
        error: 'NOT_FOUND',
        message: `Unknown API route: ${request.method} ${pathname}`,
        docs: '/api/v1/openapi.json',
      });
    },
  };
}

export default createWorkerHandler();
