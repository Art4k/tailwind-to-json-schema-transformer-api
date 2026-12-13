import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { ApiKeyRecord, SupportedChainId } from '../types.js';
import { calculateCreditsForUsdc, FREE_TIER_LIMIT_PER_HOUR } from './config.js';

interface PersistedData {
  keysByHash: Record<string, Omit<ApiKeyRecord, 'apiKey'>>;
  redeemedTxs: Record<string, string>; // "chain:txhash" -> keyHash
}

export interface KeyStoreOptions {
  storePath?: string;
  freeTierLimitPerHour?: number;
}

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetAtEpochSec: number;
}

export function hashApiKey(apiKey: string): string {
  return crypto.createHash('sha256').update(apiKey).digest('hex');
}

export class ApiKeyStore {
  private readonly storePath?: string;
  private readonly freeTierLimitPerHour: number;
  private keysByHash = new Map<string, Omit<ApiKeyRecord, 'apiKey'>>();
  private redeemedTxs = new Map<string, string>();
  private freeTierBuckets = new Map<string, { count: number; windowStartMs: number }>();

  constructor(options: KeyStoreOptions = {}) {
    this.storePath = options.storePath;
    this.freeTierLimitPerHour = options.freeTierLimitPerHour ?? FREE_TIER_LIMIT_PER_HOUR;
    this.loadFromDisk();
  }

  private loadFromDisk(): void {
    if (!this.storePath) return;
    try {
      if (!fs.existsSync(this.storePath)) return;
      const raw = fs.readFileSync(this.storePath, 'utf8');
      const parsed = JSON.parse(raw) as PersistedData;
      if (parsed.keysByHash) {
        for (const [k, v] of Object.entries(parsed.keysByHash)) {
          this.keysByHash.set(k, v);
        }
      }
      if (parsed.redeemedTxs) {
        for (const [k, v] of Object.entries(parsed.redeemedTxs)) {
          this.redeemedTxs.set(k, v);
        }
      }
    } catch {
      // Non-fatal: run in-memory if filesystem is unavailable/read-only
    }
  }

  private saveToDisk(): void {
    if (!this.storePath) return;
    try {
      const dir = path.dirname(this.storePath);
      fs.mkdirSync(dir, { recursive: true });
      const data: PersistedData = {
        keysByHash: Object.fromEntries(this.keysByHash.entries()),
        redeemedTxs: Object.fromEntries(this.redeemedTxs.entries()),
      };
      fs.writeFileSync(this.storePath, JSON.stringify(data, null, 2), 'utf8');
    } catch {
      // Read-only serverless filesystem fallback: keep in memory
    }
  }

  public isTxRedeemed(chain: SupportedChainId, txHash: string): boolean {
    const key = `${chain}:${txHash.trim().toLowerCase()}`;
    return this.redeemedTxs.has(key);
  }

  public issueKeyForVerifiedPayment(params: {
    chain: SupportedChainId;
    txHash: string;
    payerAddress: string;
    amountUsdc: number;
  }): { ok: true; record: ApiKeyRecord } | { ok: false; reason: string } {
    const txKey = `${params.chain}:${params.txHash.trim().toLowerCase()}`;
    if (this.redeemedTxs.has(txKey)) {
      return {
        ok: false,
        reason: 'This transaction hash has already been redeemed for an API key.',
      };
    }

    const { tier, credits } = calculateCreditsForUsdc(params.amountUsdc);
    if (credits <= 0) {
      return {
        ok: false,
        reason: 'Verified USDC amount is below the minimum required for API credits.',
      };
    }

    const randomToken = crypto.randomBytes(24).toString('base64url');
    const apiKey = `twjson_live_${randomToken}`;
    const keyHash = hashApiKey(apiKey);
    const createdAt = new Date().toISOString();

    const storedRecord: Omit<ApiKeyRecord, 'apiKey'> = {
      keyHash,
      tier,
      creditsTotal: credits,
      creditsRemaining: credits,
      requestsUsed: 0,
      chain: params.chain,
      txHash: params.txHash.trim().toLowerCase(),
      payerAddress: params.payerAddress.toLowerCase(),
      amountUsdc: params.amountUsdc,
      createdAt,
    };

    this.keysByHash.set(keyHash, storedRecord);
    this.redeemedTxs.set(txKey, keyHash);
    this.saveToDisk();

    return {
      ok: true,
      record: {
        apiKey,
        ...storedRecord,
      },
    };
  }

  public getKeyStatus(apiKey: string): Omit<ApiKeyRecord, 'apiKey'> | null {
    const keyHash = hashApiKey(apiKey.trim());
    const found = this.keysByHash.get(keyHash);
    return found ? { ...found } : null;
  }

  public consumeCredit(
    apiKey: string,
  ):
    | { ok: true; record: Omit<ApiKeyRecord, 'apiKey'> }
    | { ok: false; code: 'INVALID_KEY' | 'EXHAUSTED'; reason: string } {
    const keyHash = hashApiKey(apiKey.trim());
    const found = this.keysByHash.get(keyHash);
    if (!found) {
      return { ok: false, code: 'INVALID_KEY', reason: 'API key not found or invalid.' };
    }
    if (found.creditsRemaining <= 0) {
      return {
        ok: false,
        code: 'EXHAUSTED',
        reason: 'API key credit balance exhausted. Send micro-USDC to mint a fresh key.',
      };
    }

    found.creditsRemaining -= 1;
    found.requestsUsed += 1;
    found.lastUsedAt = new Date().toISOString();
    this.saveToDisk();

    return { ok: true, record: { ...found } };
  }

  public checkFreeTierRateLimit(clientIp: string, nowMs = Date.now()): RateLimitResult {
    const windowMs = 60 * 60 * 1000; // 1 hour
    const bucket = this.freeTierBuckets.get(clientIp);
    if (!bucket || nowMs - bucket.windowStartMs >= windowMs) {
      const next = { count: 1, windowStartMs: nowMs };
      this.freeTierBuckets.set(clientIp, next);
      return {
        allowed: true,
        limit: this.freeTierLimitPerHour,
        remaining: Math.max(0, this.freeTierLimitPerHour - 1),
        resetAtEpochSec: Math.ceil((nowMs + windowMs) / 1000),
      };
    }

    if (bucket.count >= this.freeTierLimitPerHour) {
      return {
        allowed: false,
        limit: this.freeTierLimitPerHour,
        remaining: 0,
        resetAtEpochSec: Math.ceil((bucket.windowStartMs + windowMs) / 1000),
      };
    }

    bucket.count += 1;
    return {
      allowed: true,
      limit: this.freeTierLimitPerHour,
      remaining: Math.max(0, this.freeTierLimitPerHour - bucket.count),
      resetAtEpochSec: Math.ceil((bucket.windowStartMs + windowMs) / 1000),
    };
  }

  public getStats(): { totalKeysIssued: number; totalRedeemedTxs: number } {
    return {
      totalKeysIssued: this.keysByHash.size,
      totalRedeemedTxs: this.redeemedTxs.size,
    };
  }
}
