import { DEFAULT_PAYOUT_ADDRESS, PRICING_TIERS, SUPPORTED_CHAINS } from '../billing/config.js';
import { ENGINE_VERSION } from '../parser/transformer.js';

export function buildOpenApiSpec(serverUrl = 'https://tailwind-to-json-api.vercel.app'): Record<string, unknown> {
  return {
    openapi: '3.1.0',
    info: {
      title: 'Tailwind-to-JSON Schema Transformer API',
      version: ENGINE_VERSION,
      description:
        'Developer utility API that parses HTML/JSX snippets containing Tailwind CSS utility classes into W3C Design Tokens (DTCG), structured JSON design tokens, CSS custom properties, and JSON Schema Draft 2020-12. Monetized via non-custodial L2 micro-USDC transfers.',
      license: { name: 'MIT' },
      'x-payout-address': DEFAULT_PAYOUT_ADDRESS,
    },
    servers: [
      { url: serverUrl, description: 'Primary API server' },
      { url: 'http://localhost:3000', description: 'Local development server' },
    ],
    components: {
      securitySchemes: {
        ApiKeyAuth: {
          type: 'apiKey',
          in: 'header',
          name: 'X-API-Key',
          description: 'Pay-per-request API key minted via POST /api/v1/keys/claim with a verified USDC transaction.',
        },
      },
    },
    paths: {
      '/api/v1/transform': {
        post: {
          summary: 'Transform HTML/JSX with Tailwind classes into Design-System JSON & Schema',
          security: [{ ApiKeyAuth: [] }, {}],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['html'],
                  properties: {
                    html: {
                      type: 'string',
                      description: 'HTML/JSX snippet or space-separated Tailwind utility classes (max 200KB).',
                      example: '<button class="px-6 py-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold shadow-lg">Deploy</button>',
                    },
                    format: {
                      type: 'string',
                      enum: ['full', 'tokens', 'dtcg', 'schema'],
                      default: 'full',
                    },
                    includeAst: { type: 'boolean', default: true },
                    includeCssVariables: { type: 'boolean', default: true },
                    schemaTitle: { type: 'string', default: 'TailwindDesignSystemTokens' },
                  },
                },
              },
            },
          },
          responses: {
            '200': { description: 'Transformed design tokens, DTCG tree, and JSON Schema' },
            '400': { description: 'Invalid request payload' },
            '401': { description: 'Invalid API key' },
            '402': { description: 'API key credit balance exhausted' },
            '429': { description: 'Free tier hourly rate limit exceeded' },
          },
        },
        get: {
          summary: 'Edge-cacheable GET transform for small snippets',
          parameters: [
            { name: 'html', in: 'query', required: true, schema: { type: 'string' } },
            { name: 'format', in: 'query', required: false, schema: { type: 'string', enum: ['full', 'tokens', 'dtcg', 'schema'] } },
          ],
          responses: {
            '200': { description: 'Transformed result with static CDN Cache-Control and ETag headers' },
          },
        },
      },
      '/api/v1/keys/claim': {
        post: {
          summary: 'Verify an on-chain L2/L1 USDC transfer and mint a pay-per-request API key',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['chain', 'txHash'],
                  properties: {
                    chain: { type: 'string', enum: Object.keys(SUPPORTED_CHAINS) },
                    txHash: { type: 'string', pattern: '^0x[a-fA-F0-9]{64}$' },
                  },
                },
              },
            },
          },
          responses: {
            '201': { description: 'Payment verified and API key minted' },
            '400': { description: 'Invalid chain or txHash' },
            '402': { description: 'USDC transfer not verified or below minimum amount' },
            '409': { description: 'Transaction hash already redeemed' },
          },
        },
      },
      '/api/v1/keys/status': {
        get: {
          summary: 'Check remaining credits and usage for an API key',
          security: [{ ApiKeyAuth: [] }],
          responses: {
            '200': { description: 'API key credit summary' },
            '401': { description: 'Missing or invalid X-API-Key header' },
          },
        },
      },
      '/api/v1/pricing': {
        get: {
          summary: 'List non-custodial USDC pricing tiers, supported chains, and payout address',
          responses: {
            '200': {
              description: 'Pricing configuration',
              content: {
                'application/json': {
                  example: {
                    payoutAddress: DEFAULT_PAYOUT_ADDRESS,
                    tiers: PRICING_TIERS,
                  },
                },
              },
            },
          },
        },
      },
      '/api/v1/health': {
        get: {
          summary: 'Health check and edge cache metrics',
          responses: { '200': { description: 'Service is healthy' } },
        },
      },
    },
  };
}
