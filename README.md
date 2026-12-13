# Tailwind-to-JSON Schema Transformer API

A zero-dependency TypeScript developer utility API & interactive studio that parses HTML/JSX snippets containing Tailwind CSS utility classes into clean **W3C Design Tokens (DTCG)**, normalized **Design-System JSON tokens**, **CSS custom properties**, and **JSON Schema Draft 2020-12** — hosted at €0 capital with static edge caching and non-custodial L2 micro-USDC pay-per-request monetization.

- **Live Web Studio & On-Chain Verifier**: https://art4k.github.io/tailwind-to-json-schema-transformer-api/
- **OpenAPI 3.1 Specification**: https://art4k.github.io/tailwind-to-json-schema-transformer-api/openapi.json
- **Receive-Only USDC Payout Address**: `0xd7e0DB9790F1018B53c497CDF82b09B35C74D767`

## Features

- **Resilient HTML & JSX/TSX Parser**: Supports `class="..."`, `className="..."`, `className={'...'}`, self-closing tags, and raw space-separated Tailwind utility strings.
- **Comprehensive Tailwind Resolution**:
  - Full official color palette (`50`–`950` across all 22 palettes + `black`/`white`/`transparent`/`current`), opacity modifiers (`bg-indigo-500/80`), and arbitrary colors (`bg-[#1da1f2]`).
  - Typography (`text-xs`–`text-9xl`, `text-sm/6`, `font-*`, `leading-*`, `tracking-*`, arbitrary `text-[18px]`).
  - Spacing, negative values (`-mt-4`), fractional sizing (`w-1/2`, `max-w-5xl`), borders, radii, shadows, blur/backdrop-blur, flex/grid layout, transitions, responsive breakpoints (`sm:`–`2xl:`), and state variants (`hover:`, `focus:`, `dark:`).
- **Multi-Format Outputs**: `tokens`, `dtcg` (W3C Design Tokens Community Group), `schema` (JSON Schema Draft 2020-12), `cssVariables`, and component `ast`.
- **Static Edge Caching**: `GET /api/v1/transform` emits deterministic `ETag`, `304 Not Modified`, and `Cache-Control: public, max-age=300, s-maxage=31536000, stale-while-revalidate=86400` headers for Vercel Edge / CDN caching.
- **Non-Custodial Micro-USDC Billing**:
  - Direct JSON-RPC `eth_getTransactionReceipt` verification of ERC-20 `Transfer` logs on **Base (recommended)**, **Polygon**, **Arbitrum**, **Optimism**, and **Ethereum**.
  - Replay-protected API key minting (`POST /api/v1/keys/claim`), balance inspection (`GET /api/v1/keys/status`), and IP-based Free Tier (25 req/hr).

## Pricing Tiers (Pay-Per-Request USDC)

| Tier | Price | API Credits | Effective Cost |
| --- | --- | --- | --- |
| Developer Free | `0 USDC` | 25 req/hour per IP | `$0.0000` |
| Micro Pack | `0.50 USDC` | 1,000 requests | `$0.0005/req` |
| Pro Pack | `2.00 USDC` | 10,000 requests | `$0.0002/req` |
| Scale Pack | `5.00 USDC` | 50,000 requests | `$0.0001/req` |

*Custom micro-payments starting at `0.10 USDC` are also accepted (`200` credits per `0.10 USDC`).*

## Quickstart (Local Node.js Server)

```bash
npm install
npm test        # Compiles TS, builds docs/assets/app.js + openapi.json, runs 18 tests
npm start       # Starts API + Web Studio on http://localhost:3000
```

## API Examples

### Transform HTML to Design Tokens & JSON Schema
```bash
curl -X POST http://localhost:3000/api/v1/transform \
  -H "Content-Type: application/json" \
  -d '{
    "html": "<button class=\"px-6 py-3 rounded-xl bg-indigo-600 text-white font-semibold shadow-lg\">Deploy</button>",
    "format": "full",
    "schemaTitle": "ButtonDesignTokens"
  }'
```

### Claim a Pay-Per-Request API Key with a Confirmed USDC Transfer
```bash
curl -X POST http://localhost:3000/api/v1/keys/claim \
  -H "Content-Type: application/json" \
  -d '{
    "chain": "base",
    "txHash": "0xYOUR_CONFIRMED_TX_HASH"
  }'
```

## Deploy Live Edge API (€0 Free Tiers)

### Cloudflare Workers (Recommended — 100,000 req/day Free)
Includes `src/worker.ts` and `wrangler.toml` serving both the REST API and static studio assets from the edge (with optional `KEYS_KV` persistence):
```bash
CLOUDFLARE_ACCOUNT_ID=<your-account-id> npm run deploy:cf
```

### Vercel Free Tier (Optional Serverless API)

This repository also includes `vercel.json` and `api/index.ts` pre-configured with static edge caching headers:

```bash
npx vercel --prod
```

## EU & Lithuanian Compliance

See [COMPLIANCE_EU_LT.md](./COMPLIANCE_EU_LT.md) for GDPR zero-PII architecture, non-custodial settlement rationale, and Lithuanian VMI bookkeeping notes.

## License

MIT
