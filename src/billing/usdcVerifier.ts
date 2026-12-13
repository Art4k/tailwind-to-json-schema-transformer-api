import type { SupportedChainId, UsdcVerificationResult } from '../types.js';
import {
  DEFAULT_PAYOUT_ADDRESS,
  ERC20_TRANSFER_TOPIC,
  MIN_USDC_PAYMENT,
  SUPPORTED_CHAINS,
} from './config.js';

export interface RpcLog {
  address: string;
  topics: string[];
  data: string;
}

export interface RpcTransactionReceipt {
  status?: string;
  blockNumber?: string;
  transactionHash?: string;
  from?: string;
  to?: string;
  logs?: RpcLog[];
}

export interface VerifyOptions {
  payoutAddress?: string;
  minAmountUsdc?: number;
  rpcUrlOverride?: string;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
}

const TX_HASH_REGEX = /^0x[a-fA-F0-9]{64}$/;
const EVM_ADDRESS_REGEX = /^0x[a-fA-F0-9]{40}$/;

export function isValidTxHash(txHash: string): boolean {
  return TX_HASH_REGEX.test(txHash.trim());
}

export function isValidEvmAddress(address: string): boolean {
  return EVM_ADDRESS_REGEX.test(address.trim());
}

export function decodeIndexedAddress(topic: string): string | null {
  if (!topic || !/^0x[a-fA-F0-9]{64}$/.test(topic)) return null;
  return `0x${topic.slice(26).toLowerCase()}`;
}

export function parseReceiptForUsdcTransfer(
  receipt: RpcTransactionReceipt,
  chainId: SupportedChainId,
  txHash: string,
  payoutAddress = DEFAULT_PAYOUT_ADDRESS,
  minAmountUsdc = MIN_USDC_PAYMENT,
): UsdcVerificationResult {
  const normalizedPayout = payoutAddress.toLowerCase();
  const chain = SUPPORTED_CHAINS[chainId];

  if (receipt.status !== '0x1') {
    return {
      verified: false,
      chain: chainId,
      txHash,
      payoutAddress,
      reason: `Transaction did not succeed on-chain (status=${receipt.status ?? 'unknown'}).`,
    };
  }

  const allowedContracts = new Set(chain.usdcContracts.map((a) => a.toLowerCase()));
  const logs = Array.isArray(receipt.logs) ? receipt.logs : [];

  let totalRaw = 0n;
  let payerAddress: string | undefined;
  let matchedContract: string | undefined;

  for (const log of logs) {
    const logAddr = (log.address ?? '').toLowerCase();
    if (!allowedContracts.has(logAddr)) continue;
    if (!Array.isArray(log.topics) || log.topics.length < 3) continue;
    if ((log.topics[0] ?? '').toLowerCase() !== ERC20_TRANSFER_TOPIC) continue;

    const toAddr = decodeIndexedAddress(log.topics[2]);
    if (toAddr !== normalizedPayout) continue;

    const fromAddr = decodeIndexedAddress(log.topics[1]);
    let valueRaw: bigint;
    try {
      valueRaw = BigInt(log.data && log.data !== '0x' ? log.data : '0x0');
    } catch {
      continue;
    }

    if (valueRaw > 0n) {
      totalRaw += valueRaw;
      payerAddress = payerAddress ?? fromAddr ?? receipt.from?.toLowerCase();
      matchedContract = matchedContract ?? logAddr;
    }
  }

  if (totalRaw === 0n) {
    return {
      verified: false,
      chain: chainId,
      txHash,
      payoutAddress,
      reason: `No USDC Transfer event to ${payoutAddress} found in transaction logs on ${chain.name}.`,
    };
  }

  const amountUsdc = Number(totalRaw) / 10 ** chain.decimals;
  const blockNumber = receipt.blockNumber ? parseInt(receipt.blockNumber, 16) : undefined;

  if (amountUsdc < minAmountUsdc) {
    return {
      verified: false,
      chain: chainId,
      txHash,
      payoutAddress,
      payerAddress,
      tokenContract: matchedContract,
      amountRaw: totalRaw.toString(),
      amountUsdc,
      blockNumber,
      reason: `Transferred amount (${amountUsdc.toFixed(6)} USDC) is below minimum (${minAmountUsdc.toFixed(2)} USDC).`,
    };
  }

  return {
    verified: true,
    chain: chainId,
    txHash,
    payoutAddress,
    payerAddress: payerAddress ?? receipt.from?.toLowerCase() ?? 'unknown',
    tokenContract: matchedContract,
    amountRaw: totalRaw.toString(),
    amountUsdc: Number(amountUsdc.toFixed(6)),
    blockNumber,
  };
}

async function fetchJsonRpcReceipt(
  rpcUrl: string,
  txHash: string,
  fetchFn: typeof fetch,
  timeoutMs: number,
): Promise<{ receipt: RpcTransactionReceipt | null; rpcError?: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchFn(rpcUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'eth_getTransactionReceipt',
        params: [txHash],
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      return { receipt: null, rpcError: `HTTP ${response.status} from ${rpcUrl}` };
    }

    const payload = (await response.json()) as {
      result?: RpcTransactionReceipt | null;
      error?: { message?: string };
    };

    if (payload.error) {
      return { receipt: null, rpcError: payload.error.message ?? 'Unknown JSON-RPC error' };
    }

    return { receipt: payload.result ?? null };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { receipt: null, rpcError: `RPC request failed (${rpcUrl}): ${msg}` };
  } finally {
    clearTimeout(timer);
  }
}

export async function verifyUsdcTransaction(
  chainId: SupportedChainId,
  txHash: string,
  options: VerifyOptions = {},
): Promise<UsdcVerificationResult> {
  const cleanHash = txHash.trim();
  const payoutAddress = (options.payoutAddress ?? DEFAULT_PAYOUT_ADDRESS).trim();
  const minAmountUsdc = options.minAmountUsdc ?? MIN_USDC_PAYMENT;
  const fetchFn = options.fetchFn ?? globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? 8000;

  if (!(chainId in SUPPORTED_CHAINS)) {
    return {
      verified: false,
      chain: chainId,
      txHash: cleanHash,
      payoutAddress,
      reason: `Unsupported chain "${chainId}". Supported: ${Object.keys(SUPPORTED_CHAINS).join(', ')}.`,
    };
  }

  if (!isValidTxHash(cleanHash)) {
    return {
      verified: false,
      chain: chainId,
      txHash: cleanHash,
      payoutAddress,
      reason: 'Invalid transaction hash format. Expected 0x followed by 64 hex characters.',
    };
  }

  if (!isValidEvmAddress(payoutAddress)) {
    return {
      verified: false,
      chain: chainId,
      txHash: cleanHash,
      payoutAddress,
      reason: 'Invalid payout address configuration.',
    };
  }

  const chain = SUPPORTED_CHAINS[chainId];
  const rpcCandidates = options.rpcUrlOverride ? [options.rpcUrlOverride] : chain.rpcUrls;

  let lastRpcError: string | undefined;

  for (const rpcUrl of rpcCandidates) {
    const { receipt, rpcError } = await fetchJsonRpcReceipt(rpcUrl, cleanHash, fetchFn, timeoutMs);
    if (rpcError) {
      lastRpcError = rpcError;
      continue;
    }
    if (!receipt) {
      return {
        verified: false,
        chain: chainId,
        txHash: cleanHash,
        payoutAddress,
        reason: `Transaction receipt not found on ${chain.name} yet. Wait for 1 confirmation and retry.`,
      };
    }
    return parseReceiptForUsdcTransfer(receipt, chainId, cleanHash, payoutAddress, minAmountUsdc);
  }

  return {
    verified: false,
    chain: chainId,
    txHash: cleanHash,
    payoutAddress,
    reason: lastRpcError ?? `All public RPC endpoints failed for ${chain.name}.`,
  };
}
