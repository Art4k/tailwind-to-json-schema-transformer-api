import {
  buildEip681UsdcUri,
  calculateCreditsForUsdc,
  DEFAULT_PAYOUT_ADDRESS,
  PRICING_TIERS,
  SUPPORTED_CHAINS,
} from '../billing/config.js';
import { verifyUsdcTransaction } from '../billing/usdcVerifier.js';
import { transformTailwindToJson } from '../parser/transformer.js';
import type { OutputFormat, SupportedChainId, TransformResult } from '../types.js';

const PRESETS: Record<string, string> = {
  card: `<article class="max-w-md mx-auto p-6 rounded-2xl bg-slate-900 border border-slate-800 shadow-xl hover:border-indigo-500/60 transition duration-200">
  <div class="flex items-center justify-between mb-4">
    <span class="px-3 py-1 rounded-full text-xs font-semibold tracking-wide uppercase bg-indigo-500/20 text-indigo-300">Pro Plan</span>
    <span class="text-2xl font-bold text-white">2.00 USDC</span>
  </div>
  <h2 class="text-xl font-semibold text-slate-50 mb-2">Tailwind Design Token API</h2>
  <p class="text-sm leading-relaxed text-slate-400 mb-6">
    Extract W3C DTCG tokens, CSS custom properties, and JSON Schema 2020-12 from any HTML or JSX snippet in milliseconds.
  </p>
  <button class="w-full px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-medium shadow-md cursor-pointer transition duration-150">
    Generate 10,000 API Credits
  </button>
</article>`,
  hero: `<section class="relative overflow-hidden bg-slate-950 py-20 px-6 md:px-12">
  <div class="max-w-5xl mx-auto text-center space-y-6">
    <h1 class="text-4xl md:text-6xl font-extrabold tracking-tight text-white">
      Tailwind HTML to <span class="text-emerald-400">Design-System JSON</span>
    </h1>
    <p class="max-w-2xl mx-auto text-lg text-slate-300 leading-relaxed">
      Deterministic edge-cached API for design engineers, Figma token sync, and AI UI pipelines.
    </p>
    <div class="flex flex-wrap items-center justify-center gap-4 pt-4">
      <a class="px-6 py-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold shadow-lg">Start Free</a>
      <a class="px-6 py-3 rounded-xl bg-slate-800/80 border border-slate-700 text-slate-100 font-medium">Read OpenAPI</a>
    </div>
  </div>
</section>`,
  navbar: `<header class="sticky top-0 z-50 w-full backdrop-blur-md bg-slate-950/80 border-b border-slate-800">
  <nav class="max-w-7xl mx-auto px-6 h-16 flex items-center justify-between">
    <div class="flex items-center gap-3">
      <span class="size-8 rounded-lg bg-gradient-to-br from-indigo-500 to-cyan-400 shadow-md"></span>
      <span class="font-bold text-white tracking-tight">tw2json.api</span>
    </div>
    <div class="hidden md:flex items-center gap-6 text-sm font-medium text-slate-300">
      <a class="hover:text-white transition">Playground</a>
      <a class="hover:text-white transition">Pricing</a>
      <a class="px-4 py-2 rounded-lg bg-white text-slate-950 font-semibold">Get API Key</a>
    </div>
  </nav>
</header>`,
  alert: `<div role="alert" class="flex items-start gap-3 p-4 rounded-xl bg-amber-500/10 border border-amber-500/40 text-amber-200 shadow-sm">
  <div class="flex-1">
    <p class="text-sm font-semibold text-amber-100">Edge Cache Active</p>
    <p class="text-xs text-amber-200/80 mt-1">GET /api/v1/transform responses include immutable ETag & s-maxage headers.</p>
  </div>
  <button class="px-2.5 py-1 rounded-md bg-amber-500/20 text-xs font-mono text-amber-100">Dismiss</button>
</div>`,
};

type ViewTab = 'tokens' | 'dtcg' | 'schema' | 'css' | 'ast' | 'full';

function $(id: string): HTMLElement | null {
  return document.getElementById(id);
}

function copyText(text: string, btn?: HTMLElement | null): void {
  if (!navigator.clipboard) return;
  navigator.clipboard.writeText(text).then(() => {
    if (!btn) return;
    const prev = btn.textContent;
    btn.textContent = 'Copied!';
    setTimeout(() => {
      if (prev) btn.textContent = prev;
    }, 1500);
  });
}

function initApp(): void {
  const htmlInput = $('html-input') as HTMLTextAreaElement | null;
  const jsonOutput = $('json-output') as HTMLPreElement | null;
  const statsBar = $('stats-bar');
  const copyOutputBtn = $('copy-output-btn');
  const downloadBtn = $('download-output-btn');
  const tabButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-tab]'));
  const presetButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-preset]'));

  let activeTab: ViewTab = 'tokens';
  let latestResult: TransformResult | null = null;

  function renderOutput(): void {
    if (!htmlInput || !jsonOutput) return;
    const snippet = htmlInput.value;
    const format: OutputFormat = 'full';
    const result = transformTailwindToJson(snippet, {
      format,
      includeAst: true,
      includeCssVariables: true,
      schemaTitle: 'ExtractedDesignSystem',
    });
    latestResult = result;

    let displayText = '';
    switch (activeTab) {
      case 'tokens':
        displayText = JSON.stringify(result.tokens, null, 2);
        break;
      case 'dtcg':
        displayText = JSON.stringify(result.dtcg, null, 2);
        break;
      case 'schema':
        displayText = JSON.stringify(result.jsonSchema, null, 2);
        break;
      case 'css':
        displayText = result.cssVariables ?? ':root {}';
        break;
      case 'ast':
        displayText = JSON.stringify(result.ast, null, 2);
        break;
      case 'full':
      default:
        displayText = JSON.stringify(result, null, 2);
        break;
    }

    jsonOutput.textContent = displayText;

    if (statsBar) {
      const s = result.stats;
      statsBar.innerHTML = [
        `<span class="stat-pill"><strong>${s.elementCount}</strong> elements</span>`,
        `<span class="stat-pill"><strong>${s.uniqueClasses}</strong> classes</span>`,
        `<span class="stat-pill"><strong>${s.tokenCount}</strong> tokens</span>`,
        `<span class="stat-pill"><strong>${s.coveragePercent}%</strong> resolved</span>`,
        `<span class="stat-pill mono">etag: ${result.meta.hash.slice(0, 10)}</span>`,
      ].join('');
    }
  }

  if (htmlInput) {
    htmlInput.value = PRESETS.card;
    htmlInput.addEventListener('input', renderOutput);
    renderOutput();
  }

  for (const btn of tabButtons) {
    btn.addEventListener('click', () => {
      activeTab = (btn.dataset.tab as ViewTab) ?? 'tokens';
      for (const b of tabButtons) b.classList.toggle('active', b === btn);
      renderOutput();
    });
  }

  for (const btn of presetButtons) {
    btn.addEventListener('click', () => {
      const key = btn.dataset.preset ?? 'card';
      if (htmlInput && PRESETS[key]) {
        htmlInput.value = PRESETS[key];
        renderOutput();
      }
    });
  }

  copyOutputBtn?.addEventListener('click', () => {
    if (jsonOutput?.textContent) {
      copyText(jsonOutput.textContent, copyOutputBtn);
    }
  });

  downloadBtn?.addEventListener('click', () => {
    if (!jsonOutput?.textContent || !latestResult) return;
    const isCss = activeTab === 'css';
    const blob = new Blob([jsonOutput.textContent], {
      type: isCss ? 'text/css' : 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `tailwind-${activeTab}-${latestResult.meta.hash.slice(0, 8)}.${isCss ? 'css' : 'json'}`;
    a.click();
    URL.revokeObjectURL(url);
  });

  // Billing & Non-Custodial USDC Setup
  const payoutEl = $('payout-address');
  if (payoutEl) payoutEl.textContent = DEFAULT_PAYOUT_ADDRESS;

  const copyPayoutBtn = $('copy-payout-btn');
  copyPayoutBtn?.addEventListener('click', () => copyText(DEFAULT_PAYOUT_ADDRESS, copyPayoutBtn));

  const chainSelect = $('chain-select') as HTMLSelectElement | null;
  const tierSelect = $('tier-select') as HTMLSelectElement | null;
  const contractMeta = $('chain-contract-meta');
  const eipUriInput = $('eip681-uri') as HTMLInputElement | null;
  const copyEipBtn = $('copy-eip-btn');

  function refreshPaymentInfo(): void {
    const chainId = (chainSelect?.value as SupportedChainId) || 'base';
    const tierId = tierSelect?.value || 'pro';
    const chain = SUPPORTED_CHAINS[chainId];
    const tier = PRICING_TIERS.find((t) => t.id === tierId) ?? PRICING_TIERS[2];
    const amount = tier.priceUsdc > 0 ? tier.priceUsdc : 0.5;

    if (contractMeta) {
      contractMeta.innerHTML = `
        <div><strong>Network:</strong> ${chain.name} (Chain ID: ${chain.chainIdNumeric})</div>
        <div><strong>USDC Contract:</strong> <code class="mono">${chain.usdcContracts[0]}</code></div>
        <div><strong>Est. Gas:</strong> ${chain.estimatedGasUsd}</div>
      `;
    }
    if (eipUriInput) {
      eipUriInput.value = buildEip681UsdcUri(chainId, amount, DEFAULT_PAYOUT_ADDRESS);
    }
  }

  chainSelect?.addEventListener('change', refreshPaymentInfo);
  tierSelect?.addEventListener('change', refreshPaymentInfo);
  copyEipBtn?.addEventListener('click', () => {
    if (eipUriInput?.value) copyText(eipUriInput.value, copyEipBtn);
  });
  refreshPaymentInfo();

  // Live On-Chain Verification & API Key Claim
  const verifyForm = $('verify-tx-form') as HTMLFormElement | null;
  const txInput = $('tx-hash-input') as HTMLInputElement | null;
  const apiBaseInput = $('api-base-input') as HTMLInputElement | null;
  const verifyOutput = $('verify-result');

  verifyForm?.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (!verifyOutput || !txInput || !chainSelect) return;
    const chain = chainSelect.value as SupportedChainId;
    const txHash = txInput.value.trim();
    const apiBase = (apiBaseInput?.value ?? '').trim().replace(/\/+$/, '');

    verifyOutput.className = 'verify-box loading';
    verifyOutput.textContent = `Verifying ${txHash.slice(0, 14)}... on ${SUPPORTED_CHAINS[chain].name} via JSON-RPC eth_getTransactionReceipt...`;

    // 1. If a live API endpoint is configured or same-origin API exists (localhost, Workers, Vercel), attempt /api/v1/keys/claim
    const host = window.location.hostname;
    const isStaticGitHubPages = host.endsWith('.github.io') || window.location.protocol === 'file:';
    const shouldCallApi = Boolean(apiBase) || !isStaticGitHubPages;

    if (shouldCallApi) {
      try {
        const endpoint = `${apiBase}/api/v1/keys/claim`;
        const resp = await fetch(endpoint, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ chain, txHash }),
        });
        const contentType = resp.headers.get('content-type') ?? '';
        if (contentType.includes('application/json')) {
          const data = await resp.json();
          if (resp.ok) {
            verifyOutput.className = 'verify-box success';
            verifyOutput.textContent = JSON.stringify(data, null, 2);
            return;
          }
          verifyOutput.className = 'verify-box error';
          verifyOutput.textContent = JSON.stringify(data, null, 2);
          return;
        }
      } catch {
        // Fall through to direct browser JSON-RPC verification if backend isn't running
      }
    }

    // 2. Direct non-custodial browser-side JSON-RPC verification (works 100% statically on GitHub Pages!)
    const verification = await verifyUsdcTransaction(chain, txHash, {
      payoutAddress: DEFAULT_PAYOUT_ADDRESS,
    });

    if (verification.verified && verification.amountUsdc) {
      const allocation = calculateCreditsForUsdc(verification.amountUsdc);
      verifyOutput.className = 'verify-box success';
      verifyOutput.textContent = JSON.stringify(
        {
          mode: 'direct-rpc-browser-verification',
          verified: true,
          eligibleTier: allocation.tier,
          eligibleCredits: allocation.credits,
          verification,
          nextStep: `Redeem on your deployed API server: POST /api/v1/keys/claim {"chain":"${chain}","txHash":"${txHash}"}`,
        },
        null,
        2,
      );
    } else {
      verifyOutput.className = 'verify-box error';
      verifyOutput.textContent = JSON.stringify(verification, null, 2);
    }
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initApp);
} else {
  initApp();
}
