export type OutputFormat = 'full' | 'tokens' | 'dtcg' | 'schema';

export interface TransformOptions {
  format?: OutputFormat;
  includeAst?: boolean;
  includeCssVariables?: boolean;
  includeUnrecognized?: boolean;
  schemaTitle?: string;
  minify?: boolean;
}

export interface ParsedClass {
  raw: string;
  variants: string[];
  responsive?: string;
  states: string[];
  important: boolean;
  negative: boolean;
  utility: string;
  category:
    | 'color'
    | 'typography'
    | 'spacing'
    | 'sizing'
    | 'layout'
    | 'border'
    | 'radius'
    | 'shadow'
    | 'effect'
    | 'transition'
    | 'interactivity'
    | 'unrecognized';
  property: string;
  tokenKey: string;
  cssProperty: string;
  cssValue: string;
  resolvedValue: string | number | Record<string, string | number>;
  dtcgType:
    | 'color'
    | 'dimension'
    | 'fontFamily'
    | 'fontWeight'
    | 'shadow'
    | 'duration'
    | 'cubicBezier'
    | 'number'
    | 'string';
}

export interface ElementNode {
  tag: string;
  id?: string;
  role?: string;
  classes: string[];
  tokens: ParsedClass[];
  textPreview?: string;
  children: ElementNode[];
}

export interface DtcgToken {
  $value: string | number | Record<string, string | number>;
  $type: string;
  $description?: string;
}

export interface DtcgTokenTree {
  [key: string]: DtcgToken | DtcgTokenTree;
}

export interface FlatDesignTokens {
  colors: Record<string, string>;
  typography: {
    fontFamily: Record<string, string>;
    fontSize: Record<string, { size: string; lineHeight?: string }>;
    fontWeight: Record<string, number>;
    lineHeight: Record<string, string>;
    letterSpacing: Record<string, string>;
    other: Record<string, string>;
  };
  spacing: Record<string, string>;
  sizing: Record<string, string>;
  radii: Record<string, string>;
  borders: Record<string, string>;
  shadows: Record<string, string>;
  effects: Record<string, string>;
  layout: Record<string, string>;
  transitions: Record<string, string>;
  responsiveBreakpoints: string[];
  stateVariants: string[];
}

export interface TransformStats {
  elementCount: number;
  totalClasses: number;
  uniqueClasses: number;
  resolvedClasses: number;
  unrecognizedClasses: number;
  coveragePercent: number;
  tokenCount: number;
}

export interface TransformResult {
  meta: {
    engine: string;
    version: string;
    hash: string;
    format: OutputFormat;
    generatedAt: string;
  };
  stats: TransformStats;
  tokens?: FlatDesignTokens;
  dtcg?: DtcgTokenTree;
  jsonSchema?: Record<string, unknown>;
  cssVariables?: string;
  ast?: ElementNode[];
  unrecognized?: string[];
}

export type SupportedChainId = 'base' | 'polygon' | 'arbitrum' | 'optimism' | 'ethereum';

export interface ChainConfig {
  id: SupportedChainId;
  name: string;
  chainIdNumeric: number;
  rpcUrls: string[];
  usdcContracts: string[];
  decimals: number;
  explorerTxBaseUrl: string;
  recommended?: boolean;
  estimatedGasUsd: string;
}

export interface PricingTier {
  id: 'free' | 'micro' | 'pro' | 'scale';
  name: string;
  priceUsdc: number;
  credits: number;
  costPerRequestUsd: string;
  description: string;
}

export interface UsdcVerificationResult {
  verified: boolean;
  chain: SupportedChainId;
  txHash: string;
  payoutAddress: string;
  payerAddress?: string;
  tokenContract?: string;
  amountRaw?: string;
  amountUsdc?: number;
  blockNumber?: number;
  reason?: string;
}

export interface ApiKeyRecord {
  apiKey: string;
  keyHash: string;
  tier: PricingTier['id'] | 'custom';
  creditsTotal: number;
  creditsRemaining: number;
  requestsUsed: number;
  chain: SupportedChainId;
  txHash: string;
  payerAddress: string;
  amountUsdc: number;
  createdAt: string;
  lastUsedAt?: string;
}
