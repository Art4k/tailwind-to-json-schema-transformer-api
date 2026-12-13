import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DEFAULT_PAYOUT_ADDRESS } from '../billing/config.js';
import { createWorkerHandler, type WorkerEnv, type WorkerKVNamespace } from '../worker.js';

function createMockKv(): WorkerKVNamespace & { store: Map<string, string> } {
  const store = new Map<string, string>();
  return {
    store,
    async get(key: string) {
      return store.get(key) ?? null;
    },
    async put(key: string, value: string) {
      store.set(key, value);
    },
  };
}

describe('Cloudflare Worker Edge API Adapter', () => {
  it('serves health, OpenAPI 3.1, pricing, and delegates static assets', async () => {
    const worker = createWorkerHandler();
    const env: WorkerEnv = {
      PAYOUT_ADDRESS: DEFAULT_PAYOUT_ADDRESS,
      ASSETS: {
        async fetch(req: Request) {
          return new Response(`<html>asset:${new URL(req.url).pathname}</html>`, {
            status: 200,
            headers: { 'content-type': 'text/html' },
          });
        },
      },
    };

    const healthRes = await worker.fetch(new Request('https://tw2json.workers.dev/api/v1/health'), env);
    assert.equal(healthRes.status, 200);
    const health = (await healthRes.json()) as {
      status: string;
      runtime: string;
      billing: { payoutAddress: string };
    };
    assert.equal(health.status, 'ok');
    assert.equal(health.runtime, 'cloudflare-workers-edge');
    assert.equal(health.billing.payoutAddress, DEFAULT_PAYOUT_ADDRESS);

    const specRes = await worker.fetch(
      new Request('https://tw2json.workers.dev/api/v1/openapi.json'),
      env,
    );
    assert.equal(specRes.status, 200);
    const spec = (await specRes.json()) as { openapi: string; servers: Array<{ url: string }> };
    assert.equal(spec.openapi, '3.1.0');
    assert.equal(spec.servers[0].url, 'https://tw2json.workers.dev');

    const pricingRes = await worker.fetch(
      new Request('https://tw2json.workers.dev/api/v1/pricing'),
      env,
    );
    assert.equal(pricingRes.status, 200);
    const pricing = (await pricingRes.json()) as { payoutAddress: string; chains: unknown[] };
    assert.equal(pricing.payoutAddress, DEFAULT_PAYOUT_ADDRESS);
    assert.equal(pricing.chains.length, 5);

    const homeRes = await worker.fetch(new Request('https://tw2json.workers.dev/'), env);
    assert.equal(homeRes.status, 200);
    assert.match(await homeRes.text(), /asset:\//);
  });

  it('supports edge-cached GET/POST transform with ETag 304 and free-tier rate limits', async () => {
    const worker = createWorkerHandler({ freeTierLimitPerHour: 2 });
    const html = '<div class="p-4 rounded-xl bg-indigo-600 text-white">Edge</div>';

    const r1 = await worker.fetch(
      new Request(
        `https://tw2json.workers.dev/api/v1/transform?html=${encodeURIComponent(html)}&format=tokens`,
        { headers: { 'cf-connecting-ip': '203.0.113.10' } },
      ),
    );
    assert.equal(r1.status, 200);
    const etag = r1.headers.get('etag');
    assert.ok(etag);
    assert.equal(r1.headers.get('x-cache'), 'MISS');
    assert.equal(r1.headers.get('x-ratelimit-remaining'), '1');

    const r2 = await worker.fetch(
      new Request(
        `https://tw2json.workers.dev/api/v1/transform?html=${encodeURIComponent(html)}&format=tokens`,
        {
          headers: {
            'cf-connecting-ip': '203.0.113.10',
            'if-none-match': etag,
          },
        },
      ),
    );
    assert.equal(r2.status, 304);
    assert.equal(r2.headers.get('x-cache'), 'HIT-304');

    const r3 = await worker.fetch(
      new Request('https://tw2json.workers.dev/api/v1/transform', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'cf-connecting-ip': '203.0.113.10',
        },
        body: JSON.stringify({ html }),
      }),
    );
    assert.equal(r3.status, 429);
  });

  it('verifies USDC claim, persists keys to KV, deducts credits, and blocks tx replay', async () => {
    const kv = createMockKv();
    const txHash = `0x${'a1'.repeat(32)}`;
    const worker = createWorkerHandler({
      verifyUsdcFn: async (chain, hash) => ({
        verified: true,
        chain,
        txHash: hash,
        payoutAddress: DEFAULT_PAYOUT_ADDRESS,
        payerAddress: '0x1111111111111111111111111111111111111111',
        amountUsdc: 0.5,
        amountRaw: '500000',
        blockNumber: 25000001,
      }),
    });

    const env: WorkerEnv = { KEYS_KV: kv };

    // 1. Claim key
    const claimRes = await worker.fetch(
      new Request('https://tw2json.workers.dev/api/v1/keys/claim', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ chain: 'base', txHash }),
      }),
      env,
    );
    assert.equal(claimRes.status, 201);
    const claimData = (await claimRes.json()) as {
      apiKey: string;
      tier: string;
      creditsTotal: number;
    };
    assert.match(claimData.apiKey, /^twjson_live_/);
    assert.equal(claimData.tier, 'micro');
    assert.equal(claimData.creditsTotal, 1000);
    assert.equal(kv.store.size, 2); // key:<hash> + tx:base:<txHash>

    // 2. Replay same txHash -> 409
    const replayRes = await worker.fetch(
      new Request('https://tw2json.workers.dev/api/v1/keys/claim', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ chain: 'base', txHash }),
      }),
      env,
    );
    assert.equal(replayRes.status, 409);

    // 3. Authenticated transform deducts 1 credit
    const txRes = await worker.fetch(
      new Request('https://tw2json.workers.dev/api/v1/transform', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': claimData.apiKey,
        },
        body: JSON.stringify({
          html: '<button class="px-4 py-2 bg-emerald-500 rounded-lg text-slate-950">Pay</button>',
          format: 'dtcg',
        }),
      }),
      env,
    );
    assert.equal(txRes.status, 200);
    assert.equal(txRes.headers.get('x-auth-mode'), 'api-key');
    assert.equal(txRes.headers.get('x-credits-remaining'), '999');

    // 4. Key status reflects 999 remaining
    const statusRes = await worker.fetch(
      new Request('https://tw2json.workers.dev/api/v1/keys/status', {
        headers: { 'x-api-key': claimData.apiKey },
      }),
      env,
    );
    assert.equal(statusRes.status, 200);
    const statusData = (await statusRes.json()) as {
      active: boolean;
      creditsRemaining: number;
      requestsUsed: number;
    };
    assert.equal(statusData.active, true);
    assert.equal(statusData.creditsRemaining, 999);
    assert.equal(statusData.requestsUsed, 1);
  });
});
