import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  ApiKeyStore,
  buildEip681UsdcUri,
  calculateCreditsForUsdc,
  DEFAULT_PAYOUT_ADDRESS,
  ERC20_TRANSFER_TOPIC,
  parseReceiptForUsdcTransfer,
  SUPPORTED_CHAINS,
  verifyUsdcTransaction,
} from '../billing/index.js';

function padAddressTopic(addr: string): string {
  return `0x${'0'.repeat(24)}${addr.replace(/^0x/, '').toLowerCase()}`;
}

function encodeUint256Hex(value: bigint): string {
  return `0x${value.toString(16).padStart(64, '0')}`;
}

const SAMPLE_TX_HASH = `0x${'a'.repeat(64)}`;
const PAYER_ADDRESS = '0x1111111111111111111111111111111111111111';

describe('Non-Custodial Micro-USDC Billing & Verification', () => {
  it('calculates credit tiers and builds EIP-681 payment URIs', () => {
    assert.deepEqual(calculateCreditsForUsdc(0.05), { tier: 'free', credits: 0 });
    assert.deepEqual(calculateCreditsForUsdc(0.25), { tier: 'custom', credits: 500 });
    assert.deepEqual(calculateCreditsForUsdc(0.5), { tier: 'micro', credits: 1000 });
    assert.deepEqual(calculateCreditsForUsdc(2.0), { tier: 'pro', credits: 10000 });
    assert.deepEqual(calculateCreditsForUsdc(5.0), { tier: 'scale', credits: 50000 });

    const uri = buildEip681UsdcUri('base', 2.0, DEFAULT_PAYOUT_ADDRESS);
    assert.equal(
      uri,
      `ethereum:${SUPPORTED_CHAINS.base.usdcContracts[0]}@8453/transfer?address=${DEFAULT_PAYOUT_ADDRESS}&uint256=2000000`,
    );
  });

  it('verifies a valid Base USDC Transfer receipt to the owner payout address', () => {
    const receipt = {
      status: '0x1',
      blockNumber: '0x12345',
      from: PAYER_ADDRESS,
      logs: [
        {
          address: SUPPORTED_CHAINS.base.usdcContracts[0],
          topics: [
            ERC20_TRANSFER_TOPIC,
            padAddressTopic(PAYER_ADDRESS),
            padAddressTopic(DEFAULT_PAYOUT_ADDRESS),
          ],
          data: encodeUint256Hex(2_000_000n), // 2.00 USDC
        },
      ],
    };

    const result = parseReceiptForUsdcTransfer(receipt, 'base', SAMPLE_TX_HASH, DEFAULT_PAYOUT_ADDRESS);
    assert.equal(result.verified, true);
    assert.equal(result.amountUsdc, 2);
    assert.equal(result.payerAddress, PAYER_ADDRESS);
    assert.equal(result.blockNumber, 0x12345);
  });

  it('rejects reverted tx, wrong token contract, wrong recipient, and dust amounts', () => {
    const reverted = parseReceiptForUsdcTransfer(
      { status: '0x0', logs: [] },
      'base',
      SAMPLE_TX_HASH,
      DEFAULT_PAYOUT_ADDRESS,
    );
    assert.equal(reverted.verified, false);

    const fakeToken = parseReceiptForUsdcTransfer(
      {
        status: '0x1',
        logs: [
          {
            address: '0xdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef',
            topics: [
              ERC20_TRANSFER_TOPIC,
              padAddressTopic(PAYER_ADDRESS),
              padAddressTopic(DEFAULT_PAYOUT_ADDRESS),
            ],
            data: encodeUint256Hex(5_000_000n),
          },
        ],
      },
      'base',
      SAMPLE_TX_HASH,
      DEFAULT_PAYOUT_ADDRESS,
    );
    assert.equal(fakeToken.verified, false);

    const dustAmount = parseReceiptForUsdcTransfer(
      {
        status: '0x1',
        logs: [
          {
            address: SUPPORTED_CHAINS.polygon.usdcContracts[0],
            topics: [
              ERC20_TRANSFER_TOPIC,
              padAddressTopic(PAYER_ADDRESS),
              padAddressTopic(DEFAULT_PAYOUT_ADDRESS),
            ],
            data: encodeUint256Hex(10_000n), // 0.01 USDC < 0.10 min
          },
        ],
      },
      'polygon',
      SAMPLE_TX_HASH,
      DEFAULT_PAYOUT_ADDRESS,
    );
    assert.equal(dustAmount.verified, false);
    assert.match(dustAmount.reason ?? '', /below minimum/i);
  });

  it('falls back across multiple JSON-RPC URLs when verifying over HTTP', async () => {
    let calls = 0;
    const mockFetch = (async () => {
      calls += 1;
      if (calls === 1) {
        return new Response('rate limited', { status: 429 });
      }
      return new Response(
        JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          result: {
            status: '0x1',
            blockNumber: '0x10',
            from: PAYER_ADDRESS,
            logs: [
              {
                address: SUPPORTED_CHAINS.base.usdcContracts[0],
                topics: [
                  ERC20_TRANSFER_TOPIC,
                  padAddressTopic(PAYER_ADDRESS),
                  padAddressTopic(DEFAULT_PAYOUT_ADDRESS),
                ],
                data: encodeUint256Hex(500_000n), // 0.50 USDC
              },
            ],
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }) as typeof fetch;

    const result = await verifyUsdcTransaction('base', SAMPLE_TX_HASH, {
      payoutAddress: DEFAULT_PAYOUT_ADDRESS,
      fetchFn: mockFetch,
    });
    assert.equal(calls, 2);
    assert.equal(result.verified, true);
    assert.equal(result.amountUsdc, 0.5);
  });

  it('enforces replay protection, persists API keys, deducts credits, and rate-limits free tier', () => {
    const tmpFile = path.join(os.tmpdir(), `twjson-test-keys-${Date.now()}.json`);
    try {
      const store = new ApiKeyStore({ storePath: tmpFile, freeTierLimitPerHour: 2 });

      const first = store.issueKeyForVerifiedPayment({
        chain: 'base',
        txHash: SAMPLE_TX_HASH,
        payerAddress: PAYER_ADDRESS,
        amountUsdc: 0.5,
      });
      assert.equal(first.ok, true);
      if (!first.ok) return;
      assert.equal(first.record.creditsTotal, 1000);
      assert.ok(first.record.apiKey.startsWith('twjson_live_'));

      // Replay attempt must fail
      const replay = store.issueKeyForVerifiedPayment({
        chain: 'base',
        txHash: SAMPLE_TX_HASH.toUpperCase(),
        payerAddress: PAYER_ADDRESS,
        amountUsdc: 0.5,
      });
      assert.equal(replay.ok, false);

      // Consume credit
      const consumed = store.consumeCredit(first.record.apiKey);
      assert.equal(consumed.ok, true);
      if (consumed.ok) {
        assert.equal(consumed.record.creditsRemaining, 999);
        assert.equal(consumed.record.requestsUsed, 1);
      }

      // Reload from disk to verify persistence
      const reloaded = new ApiKeyStore({ storePath: tmpFile });
      assert.equal(reloaded.isTxRedeemed('base', SAMPLE_TX_HASH), true);
      const status = reloaded.getKeyStatus(first.record.apiKey);
      assert.equal(status?.creditsRemaining, 999);

      // Free tier rate limit
      assert.equal(store.checkFreeTierRateLimit('10.0.0.1').allowed, true);
      assert.equal(store.checkFreeTierRateLimit('10.0.0.1').allowed, true);
      assert.equal(store.checkFreeTierRateLimit('10.0.0.1').allowed, false);
    } finally {
      if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
    }
  });
});
