# Stocks Maxxing submission: Stockline

Copy-paste material for the submission form. Deadline 2026-12-12 23:59 UTC.

**Name:** Stockline

**Track:** Agentic Stock Finance (stock-backed credit for agents)

**One-liner:** Stockline gives AI agents credit lines backed by their Coinbase tokenized stocks on Base. When an agent hits a paid x402 API, it draws exactly the price in USDC and pays. It repays from its own x402 revenue. No liquidation ever runs against a frozen weekend feed.

**Live app:** https://proud-hip-delayed-algorithms.trycloudflare.com (Base Sepolia)
**Live x402 sellers:** https://adds-sierra-try-donald.trycloudflare.com/health
**Demo video:** <Loom link>
**X thread:** <link to post 1>
**Code:** https://github.com/BrolabZ/stockline

## What it does
- **Just-in-time x402 credit.** The SDK hooks the x402 v2 client. On a 402 it computes the shortfall and calls `drawFor402(shortfall, payTo, ref)` before the EIP-3009 signature. Each draw is tied onchain to the one API call it paid for.
- **Market-session-aware risk.** The contract computes the US session onchain, including DST and holidays. While the market is closed or a NAV feed is frozen, borrowing power shrinks by a gap buffer: 2.33 × daily vol × √(days until the feeds resume).
- **Never liquidate against a frozen feed** (Base's B20 lending guidance). Liquidation is refused:
  - while the market is closed;
  - while a feed is stale or paused for a corporate action;
  - until the first fresh print after the reopen.
- **Revenue repays and builds reputation.** The agent's x402 payTo is its RevenueRouter. `sweep()` repays the debt first. Each clean cycle raises the credit tier, up to +10% LTV.
- **Owner mandate, enforced onchain.** Per-draw cap, daily cap, payee allowlist, expiry, and a kill switch.

## Verified onchain (Base Sepolia)
- Pool: `0x69948e56E5C9Eaa8490bc8e6c781997d868C3716`
- Just-in-time draws that paid for x402 calls:
  - $0.02: https://sepolia.basescan.org/tx/0xbf66b5635f3a0dd3706881e1da89093a374485dc7f67b1ff3836faa646944df5
  - $0.01: https://sepolia.basescan.org/tx/0xdbf3b1244b372a9430c73cf7977c8297aea68789f83d101559242063842bcc14
- Revenue sweep that repaid the debt (tier 0 → 1): https://sepolia.basescan.org/tx/0xa03358615efc995c12e8630b14169600ce9e83b3235abf5673e715dfa90af734
- 29 Foundry tests, including one that forks Base mainnet and reads the real Coinbase NAV feeds.

## Built with
- Base: Coinbase B20 tokenized stocks and Chainlink NAV feeds, Onchain Registry, Tokenized Stocks API.
- x402 v2 (`@x402/*`) with the public facilitator.
- Foundry, OpenZeppelin v5.4, viem, Hono, React, MCP SDK.

## Notes
- Testnet only. The mock stocks are priced by the live Base mainnet feeds through the keeper, so they freeze when the real feeds freeze.
- Unaudited. Not available to US persons. No stock trading.
