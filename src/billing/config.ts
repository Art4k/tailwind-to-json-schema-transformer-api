import type { ChainConfig, PricingTier, SupportedChainId } from '../types.js';

export const DEFAULT_PAYOUT_ADDRESS = '0xd7e0DB9790F1018B53c497CDF82b09B35C74D767';

// keccak256("Transfer(address,address,uint256)")
export const ERC20_TRANSFER_TOPIC =
  '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';

export const USDC_DECIMALS = 6;
export const MIN_USDC_PAYMENT = 0.1; // 0.10 USDC minimum micro-payment
export const FREE_TIER_LIMIT_PER_HOUR = 25;

export const SUPPORTED_CHAINS: Record<SupportedChainId, ChainConfig> = {
  base: {
    id: 'base',
    name: 'Base Mainnet (L2)',
    chainIdNumeric: 8453,
    rpcUrls: ['https://mainnet.base.org', 'https://base-rpc.publicnode.com'],
    usdcContracts: ['0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913'],
    decimals: 6,
    explorerTxBaseUrl: 'https://basescan.org/tx/',
    recommended: true,
    estimatedGasUsd: '< $0.005',
  },
  polygon: {
    id: 'polygon',
    name: 'Polygon PoS',
    chainIdNumeric: 137,
    rpcUrls: ['https://polygon-bor-rpc.publicnode.com', 'https://polygon-rpc.com'],
    usdcContracts: [
      '0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359', // Native USDC
      '0x2791Bca1f2de4661ED88A30C99A7a9449Aa84174', // Bridged USDC.e
    ],
    decimals: 6,
    explorerTxBaseUrl: 'https://polygonscan.com/tx/',
    estimatedGasUsd: '< $0.01',
  },
  arbitrum: {
    id: 'arbitrum',
    name: 'Arbitrum One (L2)',
    chainIdNumeric: 42161,
    rpcUrls: ['https://arb1.arbitrum.io/rpc', 'https://arbitrum-one-rpc.publicnode.com'],
    usdcContracts: [
      '0xaf88d065e77c8cC2239327C5EDb3A432268e5831', // Native USDC
      '0xFF970A61A04b1cA14834A43f5dE4533eBDDB5CC8', // Bridged USDC.e
    ],
    decimals: 6,
    explorerTxBaseUrl: 'https://arbiscan.io/tx/',
    estimatedGasUsd: '< $0.01',
  },
  optimism: {
    id: 'optimism',
    name: 'OP Mainnet (L2)',
    chainIdNumeric: 10,
    rpcUrls: ['https://mainnet.optimism.io', 'https://optimism-rpc.publicnode.com'],
    usdcContracts: [
      '0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85', // Native USDC
      '0x7F5c764cBc14f9669B88837ca1490cCa17c31607', // Bridged USDC.e
    ],
    decimals: 6,
    explorerTxBaseUrl: 'https://optimistic.etherscan.io/tx/',
    estimatedGasUsd: '< $0.01',
  },
  ethereum: {
    id: 'ethereum',
    name: 'Ethereum Mainnet',
    chainIdNumeric: 1,
    rpcUrls: ['https://ethereum-rpc.publicnode.com', 'https://cloudflare-eth.com'],
    usdcContracts: ['0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'],
    decimals: 6,
    explorerTxBaseUrl: 'https://etherscan.io/tx/',
    estimatedGasUsd: '$0.50 - $3.00',
  },
};

export const PRICING_TIERS: PricingTier[] = [
  {
    id: 'free',
    name: 'Developer Free',
    priceUsdc: 0,
    credits: FREE_TIER_LIMIT_PER_HOUR,
    costPerRequestUsd: '$0.0000',
    description: '25 API requests/hour per IP + unlimited local playground parsing.',
  },
  {
    id: 'micro',
    name: 'Micro Pack',
    priceUsdc: 0.5,
    credits: 1000,
    costPerRequestUsd: '$0.0005',
    description: '1,000 pay-per-request API credits. Ideal for CI/CD pipelines & indie apps.',
  },
  {
    id: 'pro',
    name: 'Pro Pack',
    priceUsdc: 2.0,
    credits: 10000,
    costPerRequestUsd: '$0.0002',
    description: '10,000 pay-per-request API credits. Best value for design-system sync.',
  },
  {
    id: 'scale',
    name: 'Scale Pack',
    priceUsdc: 5.0,
    credits: 50000,
    costPerRequestUsd: '$0.0001',
    description: '50,000 pay-per-request API credits. High-volume batch processing & AI agents.',
  },
];

export function calculateCreditsForUsdc(amountUsdc: number): {
  tier: PricingTier['id'] | 'custom';
  credits: number;
} {
  if (amountUsdc < MIN_USDC_PAYMENT) {
    return { tier: 'free', credits: 0 };
  }
  if (amountUsdc >= 5.0) {
    // 10,000 credits per 1 USDC at Scale tier rate ($0.0001/req)
    return { tier: 'scale', credits: Math.floor(amountUsdc * 10000) };
  }
  if (amountUsdc >= 2.0) {
    // 5,000 credits per 1 USDC at Pro tier rate ($0.0002/req)
    return { tier: 'pro', credits: Math.floor(amountUsdc * 5000) };
  }
  if (amountUsdc >= 0.5) {
    // 2,000 credits per 1 USDC at Micro tier rate ($0.0005/req)
    return { tier: 'micro', credits: Math.floor(amountUsdc * 2000) };
  }
  // Custom micro-USDC between 0.10 and 0.49 USDC: 2,000 credits per USDC (200 per 0.10 USDC)
  return { tier: 'custom', credits: Math.floor(amountUsdc * 2000) };
}

export function buildEip681UsdcUri(
  chainId: SupportedChainId,
  amountUsdc: number,
  payoutAddress = DEFAULT_PAYOUT_ADDRESS,
): string {
  const chain = SUPPORTED_CHAINS[chainId];
  const primaryUsdc = chain.usdcContracts[0];
  const rawUnits = BigInt(Math.round(amountUsdc * 10 ** chain.decimals)).toString();
  return `ethereum:${primaryUsdc}@${chain.chainIdNumeric}/transfer?address=${payoutAddress}&uint256=${rawUnits}`;
}

export function getPayoutAddress(): string {
  if (typeof process !== 'undefined' && process.env?.PAYOUT_ADDRESS) {
    return process.env.PAYOUT_ADDRESS.trim();
  }
  return DEFAULT_PAYOUT_ADDRESS;
}
