import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import { createApiContext } from '../api/handler.js';
import { ApiKeyStore, DEFAULT_PAYOUT_ADDRESS } from '../billing/index.js';
import { createAppServer } from '../server.js';

const MOCK_TX_VALID = `0x${'b'.repeat(64)}`;
const MOCK_TX_INVALID = `0x${'c'.repeat(64)}`;

describe('HTTP API & Web Studio End-to-End Integration', () => {
  let baseUrl = '';
  let closeServer: () => Promise<void>;

  before(async () => {
    const context = createApiContext({
      keyStore: new ApiKeyStore({ freeTierLimitPerHour: 100 }),
      verifyUsdcFn: async (chain, txHash) => {
        if (txHash.toLowerCase() === MOCK_TX_VALID) {
          return {
            verified: true,
            chain,
            txHash,
            payoutAddress: DEFAULT_PAYOUT_ADDRESS,
            payerAddress: '0x2222222222222222222222222222222222222222',
            amountUsdc: 2.0,
            amountRaw: '2000000',
            blockNumber: 12345678,
          };
        }
        return {
          verified: false,
          chain,
          txHash,
          payoutAddress: DEFAULT_PAYOUT_ADDRESS,
          reason: 'Mock receipt not found',
        };
      },
    });

    const { server } = createAppServer({ context });
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    closeServer = () => new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
  });

  after(async () => {
    await closeServer();
  });

  it('serves health, OpenAPI 3.1 spec, and non-custodial USDC pricing', async () => {
    const health = await fetch(`${baseUrl}/api/v1/health`).then((r) => r.json());
    assert.equal(health.status, 'ok');
    assert.equal(health.billing.payoutAddress, DEFAULT_PAYOUT_ADDRESS);

    const openapi = await fetch(`${baseUrl}/api/v1/openapi.json`).then((r) => r.json());
    assert.equal(openapi.openapi, '3.1.0');
    assert.ok(openapi.paths['/api/v1/transform']);

    const pricing = await fetch(`${baseUrl}/api/v1/pricing`).then((r) => r.json());
    assert.equal(pricing.payoutAddress, DEFAULT_PAYOUT_ADDRESS);
    assert.ok(pricing.tiers.length >= 4);
    assert.ok(pricing.chains.some((c: { id: string }) => c.id === 'base'));
  });

  it('transforms HTML via POST & edge-cacheable GET with ETag + 304 support', async () => {
    const snippet = '<button class="px-5 py-2.5 rounded-xl bg-indigo-600 text-white font-semibold">Go</button>';
    const postRes = await fetch(`${baseUrl}/api/v1/transform`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ html: snippet, format: 'full' }),
    });
    assert.equal(postRes.status, 200);
    const body = await postRes.json();
    assert.equal(body.tokens.colors['bg.indigo-600'], '#4f46e5');
    assert.equal(body.stats.coveragePercent, 100);

    // GET request with ETag and static CDN Cache-Control
    const getUrl = `${baseUrl}/api/v1/transform?html=${encodeURIComponent(snippet)}&format=dtcg`;
    const getRes1 = await fetch(getUrl);
    assert.equal(getRes1.status, 200);
    const etag = getRes1.headers.get('etag');
    assert.ok(etag);
    assert.match(getRes1.headers.get('cache-control') ?? '', /s-maxage=31536000/);

    const getRes2 = await fetch(getUrl, { headers: { 'If-None-Match': etag } });
    assert.equal(getRes2.status, 304);
  });

  it('completes full non-custodial USDC claim -> status -> authenticated transform -> replay block', async () => {
    // 1. Unverified tx fails with 402
    const badClaim = await fetch(`${baseUrl}/api/v1/keys/claim`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chain: 'base', txHash: MOCK_TX_INVALID }),
    });
    assert.equal(badClaim.status, 402);

    // 2. Verified 2.00 USDC tx mints Pro API key (10,000 credits)
    const claimRes = await fetch(`${baseUrl}/api/v1/keys/claim`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chain: 'base', txHash: MOCK_TX_VALID }),
    });
    assert.equal(claimRes.status, 201);
    const claimData = await claimRes.json();
    assert.equal(claimData.tier, 'pro');
    assert.equal(claimData.creditsTotal, 10000);
    assert.ok(claimData.apiKey.startsWith('twjson_live_'));

    // 3. Replay attempt returns 409 Conflict
    const replayRes = await fetch(`${baseUrl}/api/v1/keys/claim`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chain: 'base', txHash: MOCK_TX_VALID }),
    });
    assert.equal(replayRes.status, 409);

    // 4. Use minted API key on /api/v1/transform
    const authTransform = await fetch(`${baseUrl}/api/v1/transform`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'X-API-Key': claimData.apiKey,
      },
      body: JSON.stringify({ html: '<div class="p-4 bg-emerald-500">Paid</div>', format: 'tokens' }),
    });
    assert.equal(authTransform.status, 200);
    assert.equal(authTransform.headers.get('x-credits-remaining'), '9999');

    // 5. Status reflects 9999 remaining credits
    const statusRes = await fetch(`${baseUrl}/api/v1/keys/status`, {
      headers: { 'X-API-Key': claimData.apiKey },
    });
    assert.equal(statusRes.status, 200);
    const statusData = await statusRes.json();
    assert.equal(statusData.creditsRemaining, 9999);
    assert.equal(statusData.requestsUsed, 1);

    // 6. Invalid API key returns 401
    const badKey = await fetch(`${baseUrl}/api/v1/transform`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'X-API-Key': 'twjson_live_fake' },
      body: JSON.stringify({ html: '<div class="p-4">No</div>' }),
    });
    assert.equal(badKey.status, 401);
  });

  it('serves the static developer studio UI and bundled browser JS', async () => {
    const htmlRes = await fetch(`${baseUrl}/`);
    assert.equal(htmlRes.status, 200);
    const html = await htmlRes.text();
    assert.ok(html.includes(DEFAULT_PAYOUT_ADDRESS));
    assert.ok(html.includes('./assets/app.js'));

    const jsRes = await fetch(`${baseUrl}/assets/app.js`);
    assert.equal(jsRes.status, 200);
    const js = await jsRes.text();
    assert.ok(js.length > 1000);
  });
});
