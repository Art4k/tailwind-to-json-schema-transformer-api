# Launch Checklist — Tailwind-to-JSON Schema Transformer API

## Live Deployment
- **Live Interactive Web Studio & On-Chain Verifier (GitHub Pages)**: https://art4k.github.io/tailwind-to-json-schema-transformer-api/
- **Live OpenAPI 3.1 Specification**: https://art4k.github.io/tailwind-to-json-schema-transformer-api/openapi.json
- **GitHub Repository**: https://github.com/Art4k/tailwind-to-json-schema-transformer-api
- **Operating Cost**: €0/month (GitHub Pages static hosting + Cloudflare Workers / Vercel Free Tier ready)

## Non-Custodial Monetization Configuration
- **Receive-Only Public Payout Address**: `0xd7e0DB9790F1018B53c497CDF82b09B35C74D767`
- **Supported Networks**: Base (L2, recommended), Polygon PoS, Arbitrum One, OP Mainnet, Ethereum Mainnet
- **Verification Mechanism**: Direct public JSON-RPC `eth_getTransactionReceipt` checking official USDC contract ERC-20 `Transfer` logs + replay-protected API key issuance (`POST /api/v1/keys/claim`)
- **Pricing**: Free (25 req/hr/IP) | Micro `0.50 USDC` (1,000 reqs) | Pro `2.00 USDC` (10,000 reqs) | Scale `5.00 USDC` (50,000 reqs)

## Local Commands
```bash
# Install dev dependencies (TypeScript + esbuild)
npm install

# Typecheck & build TypeScript + browser studio bundle + OpenAPI spec
npm run typecheck
npm run build

# Run full automated test suite (18 tests: parser, USDC verifier, Node HTTP E2E, Cloudflare Worker edge adapter)
npm test

# Start local Node.js API + Web Studio on http://localhost:3000
npm start
```

## Optional Edge REST API Hosting (€0 Free Tiers)
GitHub Pages hosts the live interactive studio, browser-side TypeScript parser, OpenAPI spec, and live client-side JSON-RPC USDC verifier.
To also deploy the live edge REST API endpoints (`/api/v1/transform`, `/api/v1/keys/claim`, `/api/v1/keys/status`, `/api/v1/pricing`, `/api/v1/health`):

### Option A — Cloudflare Workers Free Tier (100,000 req/day, €0)
`src/worker.ts` + `wrangler.toml` are tested and dry-run verified (`22.02 KiB` gzipped):
```bash
# Provide CLOUDFLARE_ACCOUNT_ID (or grant Account Settings:Read on CLOUDFLARE_API_TOKEN)
CLOUDFLARE_ACCOUNT_ID=<your-account-id> npx wrangler deploy
```
*(Optional persistent KV across edge PoPs: run `npx wrangler kv namespace create KEYS_KV` and bind its ID in `wrangler.toml`.)*

### Option B — Vercel Free Tier (€0)
`vercel.json` + `api/index.ts` are pre-configured with static CDN edge caching headers:
1. Import `https://github.com/Art4k/tailwind-to-json-schema-transformer-api` in Vercel (Free Hobby Tier) or run `npx vercel --prod`.
2. (Optional) Set `PAYOUT_ADDRESS=0xd7e0DB9790F1018B53c497CDF82b09B35C74D767` (already defaulted in code).

## Verification Status
- [x] TypeScript strict build (`npm run typecheck` & `npm run build`)
- [x] Web studio bundle (`docs/assets/app.js`) & OpenAPI 3.1 (`docs/openapi.json`) generated
- [x] Automated unit & E2E tests passing (`18/18`: parser, USDC verifier, Node HTTP server, Cloudflare Worker edge adapter)
- [x] Cloudflare Worker dry-run bundle verified (`wrangler deploy --dry-run`)
- [x] Non-custodial USDC ERC-20 `Transfer` verifier & replay protection tested
- [x] EU / Lithuanian GDPR & compliance guide included (`COMPLIANCE_EU_LT.md`)
- [x] Deployed live to GitHub & GitHub Pages
