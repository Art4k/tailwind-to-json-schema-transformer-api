# EU & Lithuanian Regulatory Compliance Guide

This product (**Tailwind-to-JSON Schema Transformer API**) is architected for **€0-capital, privacy-first, non-custodial** operation in compliance with European Union and Lithuanian regulations.

## 1. GDPR (Regulation (EU) 2016/679)
- **Zero-PII Design**: The API requires no user accounts, names, email addresses, physical addresses, or payment card data.
- **No Tracking Cookies**: The web studio (`docs/index.html`) sets zero cookies, zero third-party analytics scripts, and zero advertising trackers.
- **Stateless Processing**: Submitted HTML/JSX snippets are parsed in memory and optionally cached by deterministic hash for edge performance; no user-identifying metadata is stored alongside snippets.
- **Minimal Storage**: Only SHA-256 hashes of issued API keys and public blockchain transaction hashes (`chain:txHash` for replay prevention) are persisted.

## 2. Non-Custodial Settlement & MiCA Considerations
- **Receive-Only Public Address**: Payments settle directly peer-to-peer in USDC on public EVM networks (Base, Polygon, Arbitrum, Optimism, Ethereum) to the operator's receive-only address:
  `0xd7e0DB9790F1018B53c497CDF82b09B35C74D767`.
- **No Custody / No VASP Activity**: The software never generates, stores, transmits, or accesses private keys or seed phrases, never holds customer funds, and does not exchange crypto-to-fiat on behalf of third parties. It solely reads public on-chain `eth_getTransactionReceipt` ERC-20 `Transfer` logs to meter API credits.

## 3. Lithuanian Tax & EU VAT / Accounting Guidance
- **Operating Structure**: Suitable for operation under Lithuanian Individual Activity (*Individuali veikla pagal pažymą*, VMI) or a Lithuanian/EU micro-enterprise (MB / UAB).
- **On-Chain Revenue Ledger**: Every claimed API key records `chain`, `txHash`, `blockNumber`, `amountUsdc`, and ISO-8601 `createdAt` timestamp. Record the EUR equivalent using the official ECB/Lietuvos bankas USD/EUR reference rate on the receipt date for VMI bookkeeping.
- **VAT Thresholds**: Track cumulative EU B2C digital services turnover against the EU OSS €10,000 cross-border threshold and Lithuanian domestic VAT registration threshold (€45,000/12 months) via standard VMI filings.

## 4. Consumer Rights & Digital Content Notice
- API credits are digital developer utility goods delivered instantaneously upon on-chain confirmation.
- Developers can evaluate the full parser for free (25 API req/hour + unlimited browser playground) prior to sending any micro-USDC payment.
