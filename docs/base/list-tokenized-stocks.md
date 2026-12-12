---
agent:
  instructions: Use this search API to find relevant content across this site with keywords or natural-language queries, instead of crawling individual pages. Results are returned in Markdown.
  endpoint: https://docs.base.org/.well-known/search?q={query}
  method: GET
  documentation: https://developers.cloudflare.com/ai-search/how-to/search-for-agents/
---

> ## Documentation Index
> Fetch the complete documentation index at: https://docs.base.org/llms.txt
> Use this file to discover all available pages before exploring further.

> ## Agent Instructions
> For the current source of truth, read https://docs.base.org/llms.txt and connect the Base docs MCP server at https://docs.base.org/mcp.

# List Tokenized Stocks

> Let users trade Coinbase-issued tokenized stocks on your app.

Tokenized Stocks on Base are built on the Base-native token standard, [B20](https://docs.base.org/specifications/b20.md). B20 is an extension of the ERC-20 token standard and is intended to be asset-agnostic, with tokenized stocks being one of several possible use cases.

For product details, custody, and how tokenized stocks work, see [coinbase.com/tokenize](https://coinbase.com/tokenize) and [base.org/stocks](https://www.base.org/stocks).

> [!TIP]
>
> The public [Tokenized Stocks API](https://docs.base.org/sdks/tokenized-stocks/overview.md) returns the tokenized-stock records currently exposed through the API, including contract addresses, normalized token supplies, multipliers, and Chainlink-based NAV/reference values (when configured), in a single read-only request with no API key required.

## Token Information and Listings

Tokenized stocks launch similarly to any ERC-20 token: name, symbol, and icon come from the usual sources, along with a few notable B20 specifics. Standard ERC-20 methods and events are supported natively.

* **Onchain:** [`name`](https://docs.base.org/specifications/b20/reference/interfaces/ib20/name), [`symbol`](https://docs.base.org/specifications/b20/reference/interfaces/ib20/symbol), [`decimals`](https://docs.base.org/specifications/b20/reference/interfaces/ib20/decimals), and [`contractURI`](https://docs.base.org/specifications/b20/reference/interfaces/ib20/contract-uri) ([ERC-7572](https://eips.ethereum.org/EIPS/eip-7572) metadata).
* **Offchain:** icons, metadata, and approved prospectuses are served through the Tokenized Stocks API ([Get Token Icon](https://docs.base.org/sdks/tokenized-stocks/api-reference/get-token-icon.md), [Get Token Metadata](https://docs.base.org/sdks/tokenized-stocks/api-reference/get-token-metadata.md), [Get Token Prospectus](https://docs.base.org/sdks/tokenized-stocks/api-reference/get-token-prospectus.md), and [List Cached Prospectuses](https://docs.base.org/sdks/tokenized-stocks/api-reference/list-cached-prospectuses.md)), as well as canonical token lists and market-data aggregators.
* **API:** the [List Tokenized Stocks](https://docs.base.org/sdks/tokenized-stocks/api-reference/list-tokenized-stocks.md) endpoint returns `contract_address`, `symbol`, `name`, `description`, `decimals`, and `multiplier` for each token. Depending on the token, it can also return `icon_url`, `total_supply`, `isin`, `adgm_isin`, `paused_features`, `nav_price`, `nav_price_updated_at`, and `first_mint_date`; default-valued fields, empty arrays, and unset timestamps may be omitted.

B20 specifics:

* **Address-first indexing:** identify tokens by contract address rather than ticker or symbol. Metadata (`name`, `symbol`, `contractURI`) is mutable onchain and should be indexed accordingly.
* **Ticker convention:** Coinbase tokenized stock tickers append a lowercase `c` to the underlying stock symbol (for example, `TSLAc` or dotted share classes such as `BRK.Bc`).
* **Security identifiers:** `isin` is the underlying stock's ISIN; `adgm_isin` is the tokenized security's ADGM ISIN from its approved primary prospectus (distinct from `isin`, omitted when unavailable).
* **Discovery:** discover new B20 tokens onchain by watching [`B20Created`](https://docs.base.org/specifications/b20/reference/interfaces/ib20-factory), or poll [List Tokenized Stocks](https://docs.base.org/sdks/tokenized-stocks/api-reference/list-tokenized-stocks.md) and [Get Token Total Supply](https://docs.base.org/sdks/tokenized-stocks/api-reference/get-token-total-supply.md).

## Corporate Actions

**B20 tokenized stocks do not rebase.** When a dividend, forward stock split, or reverse stock split occurs, a holder's raw ERC-20 balance (`balanceOf`), transfer amounts (`transfer`, `transferFrom`), allowances, and `totalSupply` never change. Only the token's onchain [ERC-8056](https://eips.ethereum.org/EIPS/eip-8056) UI multiplier changes.

Because raw balances stay fixed and the token's total-return value tracks `Underlying Equity Market Price × Multiplier`, the token price stays continuous across stock splits and dividend reinvestments. **No wrapped token is required** to integrate B20 tokenized stocks with AMMs, lending pools, vaults, options, or perpetuals.

> [!WARNING]
>
> One B20 token does not permanently equal one underlying share. Raw ERC-20 units (`balanceOf`) stay fixed across corporate actions; read `balanceOfUI(account)` or multiply by `uiMultiplier() / 1e18` when displaying or converting to underlying share equivalents.

### Worked Examples

Each example starts from a holder with `10` raw tokens and an initial multiplier of `1.0` (`1e18`), where `balanceOf(user)` is `10` and `balanceOfUI(user)` is `10` share equivalents. Cash dividends are reinvested into underlying shares after applicable withholding and fees rather than distributed as cash onchain.

| Corporate Action | Underlying Share Price | Multiplier (`uiMultiplier`) | Raw Balance (`balanceOf`) | Share-Equivalent UI Balance (`balanceOfUI`) | Total-Return Token Price | Position Value |
| - | - | - | - | - | - | - |
| **2-for-1 stock split** | `$200` → `$100` | `1.0` → `2.0` (`2e18`) | `10` (unchanged) | `10` → `20` shares | `$200` (continuous) | `$2,000` (unchanged) |
| **2% net cash dividend** | `$200` → `$196` (ex-div) | `1.0` → `1.02` (`1.02e18`) | `10` (unchanged) | `10` → `10.2` shares | `~$199.92` (continuous) | `~$1,999.20` |
| **1-for-2 reverse split** | `$50` → `$100` | `1.0` → `0.5` (`5e17`) | `10` (unchanged) | `10` → `5` shares | `$50` (continuous) | `$500` (unchanged) |

### Corporate Action Lifecycle

1. **Onchain announcement and schedule:** the issuer wraps `updateUIMultiplier(newMultiplier, effectiveAt)` inside [`announce`](https://docs.base.org/specifications/b20/reference/interfaces/ib20-asset/announce), emitting `Announcement(id, description, uri)` and `UIMultiplierUpdated(oldMultiplier, newMultiplier, effectiveAtTimestamp)`.
2. **Offchain mint/redeem and oracle pause:** mint and redeem pause offchain and the Onchain Registry sets `paused = true` so the Chainlink NAV feed freezes at its last valid value. Onchain ERC-20 transfers are **not** paused.
3. **Maturation at `effectiveAt`:** once `block.timestamp >= effectiveAt`, `uiMultiplier()` and `balanceOfUI()` return the new values automatically. Maturation writes no storage and emits **no second event** — indexers must not wait for a log at `effectiveAt`.
4. **Oracle resume:** once both the underlying share price and the onchain multiplier reflect the post-action values, the registry clears the pause flag and the Chainlink feed resumes publishing.
5. **Inspect via API:** call [List Corporate Actions](https://docs.base.org/sdks/tokenized-stocks/api-reference/list-corporate-actions.md) (`GET /v1/tokenized-stocks/corporate-actions`, optionally filtered by `ticker`) to browse announced and applied actions, or call [Get Corporate Action](https://docs.base.org/sdks/tokenized-stocks/api-reference/get-corporate-action.md) (`GET /v1/tokenized-stocks/corporate-actions/{id}`) using the action `id` (or the UUID at the end of the onchain `Announcement` event's `uri`, not the event `id` argument) to read status (`ANNOUNCED` vs. `APPLIED`), timestamps, and normalized `multiplier_before` / `multiplier_after`.

### Integrator Rules for Multipliers

* **Detect a live pending update with `effectiveAt() > block.timestamp`:** never check `effectiveAt() == 0`, because `effectiveAt()` retains the past timestamp after maturation. Read `newUIMultiplier()` for the scheduled value.
* **Index `UIMultiplierUpdated` only:** ignore the deprecated `MultiplierUpdated` event so instant overrides are not double-counted, and discard any scheduled update later revoked by `UIMultiplierUpdateCancelled`.
* **Store and settle in raw ERC-20 units:** integer division in `raw * multiplier / 1e18` rounds down, so a round trip through `toUIAmount` and `fromUIAmount` can lose 1 unit in the last place (ULP). Keep internal accounting, deposits, withdrawals, pool reserves, and collateral balances in raw `balanceOf` units; apply `balanceOfUI` only for share-count presentation.

For the normative multiplier model, see [UI Multipliers](https://docs.base.org/specifications/b20/concepts/multipliers.md).

## Integration Patterns by Venue

Because B20 tokenized stocks keep raw balances fixed across corporate actions, every standard ERC-20 venue integrates directly with the native token contract without a wrapper.

| Venue Type | Accounting Unit | Pricing Source | Key Integration Notes |
| - | - | - | - |
| **DEXs, AMMs, and aggregators** | Raw ERC-20 (`balanceOf`, `transfer`) | Pool reserves / market quotes | Pools do not break on dividends or splits. Remember `approve()` is not policy-gated; blocked senders or receivers revert on transfer. See [Integrate Trading](https://docs.base.org/build-on-base/integrate-defi/integrate-trading.md) for swap routing on Base. |
| **Lending, borrowing, and collateral** | Raw ERC-20 (`balanceOf`, `transfer`) | Chainlink total-return NAV feed | Non-rebasing collateral keeps share and debt accounting intact across corporate actions. Enforce `updatedAt` staleness bounds and **never liquidate against a frozen feed** (off-hours or corporate-action pauses). |
| **Options, perpetuals, and derivatives** | Raw ERC-20 (`balanceOf`, `transfer`) | Chainlink total-return NAV feed or market index | Strike prices denominated per raw B20 token remain continuous across splits and dividends — no strike adjustment or wrapper contract is needed. Enforce oracle staleness bounds around corporate-action windows and off-hours. |
| **Wallets, exchanges, and portfolio apps** | Settle in raw ERC-20; optionally display `balanceOfUI` | DEX market price for trading; `nav_price` for reference only | Always account deposits and withdrawals in raw ERC-20 units. Identify tokens by contract address (symbols can change onchain), distinguish `nav_price` from execution prices, and never confuse token addresses with Chainlink feed addresses. |

## Integration Quickstart

Read a holder's raw ERC-20 balance, share-equivalent UI balance, current multiplier, and any scheduled corporate-action multiplier update with parallel contract reads (comparing `effectiveAt` against `block.timestamp`):

```typescript read-position.ts lines wrap expandable highlight={26-30,33} theme={null}
import {
  createPublicClient,
  formatUnits,
  http,
  parseAbi,
  type Address,
} from "viem";
import { base } from "viem/chains";

const b20AssetAbi = parseAbi([
  "function decimals() view returns (uint8)",
  "function balanceOf(address account) view returns (uint256)",
  "function balanceOfUI(address account) view returns (uint256)",
  "function uiMultiplier() view returns (uint256)",
  "function newUIMultiplier() view returns (uint256)",
  "function effectiveAt() view returns (uint256)",
]);

const client = createPublicClient({ chain: base, transport: http() });

export async function readStockPosition(token: Address, holder: Address) {
  const [block, decimals, rawBalance, uiBalance, currentMultiplier, pendingMultiplier, effectiveAt] =
    await Promise.all([
      client.getBlock(),
      client.readContract({ address: token, abi: b20AssetAbi, functionName: "decimals" }),
      client.readContract({ address: token, abi: b20AssetAbi, functionName: "balanceOf", args: [holder] }),
      client.readContract({ address: token, abi: b20AssetAbi, functionName: "balanceOfUI", args: [holder] }),
      client.readContract({ address: token, abi: b20AssetAbi, functionName: "uiMultiplier" }),
      client.readContract({ address: token, abi: b20AssetAbi, functionName: "newUIMultiplier" }),
      client.readContract({ address: token, abi: b20AssetAbi, functionName: "effectiveAt" }),
    ]);

  const hasPendingUpdate = effectiveAt > block.timestamp;

  return {
    rawTokens: formatUnits(rawBalance, decimals),
    shareEquivalents: formatUnits(uiBalance, decimals),
    multiplier: formatUnits(currentMultiplier, 18),
    pendingUpdate: hasPendingUpdate
      ? { multiplier: formatUnits(pendingMultiplier, 18), effectiveAt: Number(effectiveAt) }
      : null,
  };
}
```

When reading a Chainlink total-return NAV feed onchain, always verify `answer > 0` and enforce a staleness bound on `updatedAt` so your app never settles or liquidates against a frozen feed:

```typescript read-nav-feed.ts lines wrap expandable highlight={12-15} theme={null}
const aggregatorV3Abi = parseAbi([
  "function decimals() view returns (uint8)",
  "function latestRoundData() view returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound)",
]);

export async function readNavPrice(feedAddress: Address, maxAgeSeconds: number) {
  const [decimals, [, answer, , updatedAt]] = await Promise.all([
    client.readContract({ address: feedAddress, abi: aggregatorV3Abi, functionName: "decimals" }),
    client.readContract({ address: feedAddress, abi: aggregatorV3Abi, functionName: "latestRoundData" }),
  ]);

  const ageSeconds = Math.floor(Date.now() / 1000) - Number(updatedAt);
  if (answer <= 0n || ageSeconds > maxAgeSeconds) {
    throw new Error(`Stale or frozen NAV feed (age: ${ageSeconds}s)`);
  }

  return {
    navPrice: formatUnits(answer, decimals),
    updatedAt: Number(updatedAt),
  };
}
```

## B20 Token Features

### Multipliers

The [multiplier](https://docs.base.org/specifications/b20/reference/interfaces/ib20-asset/multiplier.md) variable scales displayed share counts without changing raw ERC-20 balances (see [Corporate Actions](#corporate-actions) above for worked split and dividend examples). Multiplier updates come in two forms:

* **Scheduled (ERC-8056):** set a future-dated change with [`updateUIMultiplier`](https://docs.base.org/specifications/b20/reference/interfaces/ib20-asset/update-ui-multiplier), which gives advance onchain notice. Use this for routine corporate actions.
* **Instant (deprecated):** [`updateMultiplier`](https://docs.base.org/specifications/b20/reference/interfaces/ib20-asset/update-multiplier) applies immediately and clears any pending scheduled change. It is a retained emergency failsafe; prefer the scheduled path.
* **Cancellation:** clear a pending scheduled update with [`cancelUIMultiplierUpdate`](https://docs.base.org/specifications/b20/reference/interfaces/ib20-asset/cancel-ui-multiplier-update).

The B20 contract provides ERC-8056 helper functions for common calculations, where `raw` is the number of B20 units and `ui` is the quantity of stocks redeemable:

| Function | Description |
| - | - |
| [`uiMultiplier()`](https://docs.base.org/specifications/b20/reference/interfaces/ib20-asset/ui-multiplier) | Current effective multiplier (WAD) |
| [`newUIMultiplier()`](https://docs.base.org/specifications/b20/reference/interfaces/ib20-asset/new-ui-multiplier) | Scheduled pending multiplier (valid while `effectiveAt() > block.timestamp`) |
| [`effectiveAt()`](https://docs.base.org/specifications/b20/reference/interfaces/ib20-asset/effective-at) | Timestamp when the pending multiplier takes effect |
| [`balanceOfUI(account)`](https://docs.base.org/specifications/b20/reference/interfaces/ib20-asset/balance-of-ui) | Raw balance × multiplier |
| [`totalSupplyUI()`](https://docs.base.org/specifications/b20/reference/interfaces/ib20-asset/total-supply-ui) | Raw total supply × multiplier |
| [`toUIAmount(raw)`](https://docs.base.org/specifications/b20/reference/interfaces/ib20-asset/to-ui-amount) | Convert raw amount to UI amount |
| [`fromUIAmount(ui)`](https://docs.base.org/specifications/b20/reference/interfaces/ib20-asset/from-ui-amount) | Convert UI amount to raw |

`multiplier()` and `scaledBalanceOf(account)` remain the canonical B20 names; `uiMultiplier()` and `balanceOfUI(account)` are their ERC-8056 aliases and return the same values. `toScaledBalance` and `toRawBalance` remain callable but are deprecated in favor of `toUIAmount` and `fromUIAmount`. See the [Cobalt multiplier changelog](https://docs.base.org/base-chain/specs/reference/b20/changelog/02-cobalt-b20asset-multiplier.md#functions).

### Policies

To comply with any regulatory requirements that apply to a particular asset, [policies](https://docs.base.org/specifications/b20/reference/interfaces/i-policy-registry.md) that manage allowlists and blocklists may be implemented. Policies determine whether a transfer is allowed or rejected.

The B20 contract provides the [`isAuthorized(policyID, account)`](https://docs.base.org/specifications/b20/reference/interfaces/i-policy-registry/is-authorized) function, which you can use to determine whether a specific account is allowed to transfer funds. It never reverts, so a policy ID that doesn't exist still returns a result; check `policyExists(policyId)` before you rely on it.

> [!NOTE]
>
> The standard [`approve()`](https://docs.base.org/specifications/b20/reference/interfaces/ib20/approve) function is not policy gated. Checking whether a quantity of funds is approved to be transferred does not guarantee that the funds aren't blocked by a policy.

### Pauses

Onchain [pauses](https://docs.base.org/specifications/b20/reference/interfaces/ib20/pause.md) are unlikely, but be aware that B20s allow specific functions within a contract to be paused. Monitor these to maintain an accurate understanding of whether funds can be transferred at a given point in time.

### Announcements

Sensitive operations are wrapped in onchain [announcement events](https://docs.base.org/specifications/b20/reference/interfaces/ib20-asset/announce.md): [`announce`](https://docs.base.org/specifications/b20/reference/interfaces/ib20-asset/announce) emits [`Announcement (id, description, uri)`](https://docs.base.org/specifications/b20/reference/interfaces/ib20-asset), then [`EndAnnouncement`](https://docs.base.org/specifications/b20/reference/interfaces/ib20-asset). Integrators index these to catch corporate actions as they execute, and pass the UUID at the end of `uri` to [Get Corporate Action](https://docs.base.org/sdks/tokenized-stocks/api-reference/get-corporate-action.md) to fetch structured status and multiplier details.

Two design points:

* Announcements can be atomically bundled with the token change they describe (for example, the multiplier update for a stock split), keeping onchain records clean.
* Descriptions are intentionally human-readable onchain to support public reporting requirements.

**Admin actions:** admin operations and multiplier updates ([`OPERATOR_ROLE`](https://docs.base.org/specifications/b20/reference/interfaces/ib20-asset/operator-role)) execute when the role holder calls (scheduled multiplier updates flip at `effectiveAt`); the B20 standard has no built-in timelock. The `Announcement` and `EndAnnouncement` events are public notice, not an enforced delay. Any timelock or multisig is applied by the issuer at the governance layer.

### Extra Metadata

Issuers can store arbitrary key/value data onchain via [`extraMetadata(key)`](https://docs.base.org/specifications/b20/reference/interfaces/ib20-asset/extra-metadata) (for example, security identifiers such as ISIN and CUSIP).

### Name and Symbol

Name and symbol are updatable onchain ([`updateName`](https://docs.base.org/specifications/b20/reference/interfaces/ib20/update-name), [`updateSymbol`](https://docs.base.org/specifications/b20/reference/interfaces/ib20/update-symbol)), so the token can track offchain changes to the underlying without redeploying.

### Memos

[`transferWithMemo`](https://docs.base.org/specifications/b20/reference/interfaces/ib20/transfer-with-memo) and [`transferFromWithMemo`](https://docs.base.org/specifications/b20/reference/interfaces/ib20/transfer-from-with-memo) attach a `bytes32` reference to an individual transfer (emitted as a `Memo` event), for annotating transfers with offchain data for reconciliation and reporting.

### Supply Cap

An optional supply cap bounds total supply, mitigating over-minting from operational errors or a compromise.

## Compliance

Coinbase Tokenized Stocks are offered under Regulation S and are available only to persons in eligible jurisdictions outside of the United States. Coinbase is the issuer, licensed and authorized by the Abu Dhabi Global Market's Financial Services Regulatory Authority (ADGM FSRA). Holding and trading on the secondary market is permissionless; KYC happens only in the primary mint and redeem flows restricted to Authorized Participants (APs). Integrators are responsible for applying applicable jurisdictional and eligibility restrictions in their own apps.

* **Policies:** onchain policies can block specific addresses, such as sanctioned addresses; a blocked transfer reverts (see [Policies](#policies) above).
* **Mint and redeem:** minting and redeeming underlying shares is restricted to KYC-onboarded institutional partners and APs.
* **Prospectuses:** each tokenized stock has an ADGM-approved prospectus accessible via [List Cached Prospectuses](https://docs.base.org/sdks/tokenized-stocks/api-reference/list-cached-prospectuses.md) and [Get Token Prospectus](https://docs.base.org/sdks/tokenized-stocks/api-reference/get-token-prospectus.md).

**Security and audits:** tokenized stocks are B20 native precompiles, not separately deployed contracts, so there is no per-asset contract and no per-address verified contract on Basescan (precompiles hold no bytecode). B20 shipped in Base's Beryl upgrade on code audited by Base and Spearbit, with ongoing Cantina (smart contract) and HackerOne (offchain and infrastructure) bug-bounty coverage. Every token shares the same audited implementation.

## Contract Addresses

Each tokenized stock is a B20 token with its own address. B20 tokens are native precompiles, so the address holds no bytecode on Basescan. Use the token address to list, trade, or index a stock; don't use the Chainlink feed addresses under [Price Feeds](#price-feeds), which are price oracles, not tokens.

Search or page through every tokenized stock below, or find them on the [Base assets page](https://www.base.org/assets?utm_source=docs). To fetch token addresses programmatically, call the [List Tokenized Stocks](https://docs.base.org/sdks/tokenized-stocks/api-reference/list-tokenized-stocks.md) endpoint (`GET https://api.coinbase.com/v1/tokenized-stocks`). For protocol contracts, use the [List Protocol Contract Addresses](https://docs.base.org/sdks/tokenized-stocks/api-reference/list-protocol-contract-addresses.md) endpoint. The Onchain Registry that the price feeds read is at `0x3f3E8cf41cdd3b1D118c16471aB0113DfDDd5CaD`.

## Price Feeds

A tokenized stock's price is available from both onchain and offchain sources. In every case, the price is derived from the same relationship: the underlying equity's market price scaled by the token's multiplier.

```text Token price formula theme={null}
Token Price = Underlying Equity Market Price × Multiplier
```

The multiplier is sourced per token and is WAD-scaled (a fixed-point number with 18 decimals). To get the real factor, divide the onchain value by that scale; call [`WAD_PRECISION()`](https://docs.base.org/specifications/b20/reference/interfaces/ib20-asset/wad-precision) to read the scale (it returns `1e18`).

### Onchain

Chainlink is the onchain price option at launch for tokens with a configured NAV feed. Not every listed tokenized stock has a Chainlink feed; check [List NAV Feed Addresses](https://docs.base.org/sdks/tokenized-stocks/api-reference/list-nav-feed-addresses.md) (`GET https://api.coinbase.com/v1/tokenized-stocks/nav-feeds`) for the current set. Each configured feed runs 24/5, holds the last close on weekends and holidays, and freezes during corporate actions. Feeds implement the standard Chainlink V3 aggregator interface and are read through the proxy, exactly like a crypto price feed; read the latest value with `latestRoundData()`.

For tokens with a configured feed, the [Tokenized Stocks API](https://docs.base.org/sdks/tokenized-stocks/api-reference/list-tokenized-stocks.md) also returns `nav_price`, the most recently published Chainlink-based NAV/reference value, along with `nav_price_updated_at` and the current `multiplier`. Tokens without a configured feed omit `nav_price_updated_at` and can omit `nav_price` or return zero; do not treat a missing or zero value as a usable price. `nav_price` is not a live bid/ask or execution price: read `nav_price_updated_at` and apply the same staleness bounds you would to `updatedAt` before relying on it.

Unlike standard market-rate feeds, Coinbase feeds report **Total Return Values** rather than raw equity prices, so the price reflects the underlying's total return including corporate-action adjustments. Chainlink uses this same approach for other tokenized-equity issuers, including [Ondo and Robinhood](https://docs.chain.link/data-feeds/tokenized-equity-feeds/providers). The underlying price is sourced from Chainlink's equity price feeds (traditional market data), not from onchain or DEX trading of the token; the token's DEX price does not feed the oracle.

The feed reads the multiplier and a pause flag from Coinbase's onchain oracle registry, a single contract (separate from the tokens) that returns both values for a token in one call:

* **Normal (`paused = false`):** the feed publishes underlying price × multiplier.
* **Paused (`paused = true`):** the feed stops publishing and holds the last known good value.

> [!WARNING]
>
> During market hours the feed updates on a 0.5% price deviation or at least every 24 hours (its heartbeat). Off-hours (nights, weekends, holidays, and corporate-action pauses) it stops updating and holds the last value, so `updatedAt` stops advancing while the contract stays callable. Always read `updatedAt` and apply staleness bounds before relying on the price; never settle or liquidate against a frozen feed.

During a corporate action:

* Mint and redeem pause offchain, but the token is not paused onchain, so transfers are not blocked.
* The feed freezes (the registry pause flag is set) and its price goes stale.
* Because the feed is total-return, there is no price discontinuity: the multiplier and underlying price move in opposite directions and cancel (a 10:1 split drops the price \~10x and raises the multiplier \~10x).
* **Fail-safe:** the feed resumes only after Coinbase confirms the underlying price and multiplier both reflect the new values. If one updates before the other, the feed stays frozen at the pre-pause price rather than publishing a half-applied value.

**Chainlink data feeds on Base.** Each listed Coinbase tokenized stock with a configured Chainlink feed appears in the table below, next to the token it prices. Feed addresses are price oracles, not tokens: for every token contract address, see [Contract Addresses](#contract-addresses). To fetch the feeds programmatically, call the [List NAV Feed Addresses](https://docs.base.org/sdks/tokenized-stocks/api-reference/list-nav-feed-addresses.md) endpoint (`GET https://api.coinbase.com/v1/tokenized-stocks/nav-feeds`), which returns each token's feed address. A token with no entry there has no configured NAV feed. You can also look up feeds on Chainlink's [price feed addresses page](https://docs.chain.link/data-feeds/price-feeds/addresses?network=base) by selecting Base Mainnet. Read each feed via `latestRoundData()` on its proxy address. All feeds return 8 decimals, cover US equities (24/5 market hours), and update on a 0.5% price deviation or a 24-hour heartbeat. Values are total-return; apply the pause and staleness handling above.

### Offchain

Offchain price data can be sourced from providers such as CoinGecko, CoinMarketCap, or RWA. These aggregators track the token's live market price from the DEXs where the B20 trades, which runs 24/7 whenever the secondary market is active.

Two common patterns are used to determine value:

* Directly reading the token's market price from a provider that tracks the B20 asset.
* Reading the underlying reference price and applying the multiplier calculation manually.

### Historical Data

For historical OHLC and time-series data, use offchain market-data providers. For tokens with a configured Chainlink NAV feed in `/v1/tokenized-stocks/nav-feeds`, you can also query Chainlink round history by `roundId`. For tokens without a configured feed, use offchain market-data providers or DEX market prices (see [Offchain](#offchain)).

Since prices are total-return (multiplier-adjusted), reconstruct the series consistently by applying the multiplier history if starting from raw share prices. Build that history from [`UIMultiplierUpdated`](https://docs.base.org/specifications/b20/reference/interfaces/ib20-asset) events, emitted by both scheduled and instant multiplier changes, and date each change by its `effectiveAtTimestamp`, not the block time. Drop any scheduled update later cancelled by a `UIMultiplierUpdateCancelled` event: it emitted `UIMultiplierUpdated` but never took effect.

## Frequently Asked Questions

> [accordion] Do B20 tokenized stocks rebase?
>
> No. `balanceOf`, `transfer`, `transferFrom`, `allowance`, and `totalSupply` never change on dividends or stock splits. Corporate actions update only the onchain ERC-8056 UI multiplier (`uiMultiplier()`), keeping raw balances fixed and total-return token prices continuous.

> [accordion] Do I need a wrapped token to integrate with AMMs, lending, or options protocols?
>
> No. Because B20 tokenized stocks are natively non-rebasing, AMM pools, lending markets, vaults, options contracts, and perpetuals work directly with the native B20 token contract without wrapping or unwrapping.

> [accordion] How are cash dividends and stock splits handled?
>
> Cash dividends are reinvested into underlying shares (after applicable withholding and fees) and reflected by increasing the token's onchain multiplier rather than distributing cash onchain. Forward and reverse stock splits also update the multiplier while leaving raw token balances unchanged. See [Corporate Actions](#corporate-actions).

> [accordion] Why is there no contract bytecode or verified source on Basescan?
>
> Tokenized stocks on Base are B20 native precompiles executed by the Base node rather than separately deployed EVM contracts, so individual token addresses hold no deployed bytecode. Every B20 token shares the same audited precompile implementation shipped in the Beryl upgrade and updated in subsequent Base upgrades.

> [accordion] When can tokenized stocks be traded vs. when do price feeds update?
>
> Tokens live onchain and can be transferred or traded on Base DEXs 24/7, including weekends and US market holidays. Chainlink NAV feeds follow traditional 24/5 US equity market hours and hold their last valid value overnight, on weekends, on holidays, and during corporate-action pauses. Always check `updatedAt` before relying on a feed price.

> [accordion] Who can mint or redeem tokenized stocks?
>
> Primary minting and redemption are restricted to KYC-onboarded institutional partners and Authorized Participants (APs). Secondary-market holding and trading on Base are permissionless for eligible users outside the United States and other restricted jurisdictions.

> [accordion] Can B20 tokenized stocks be used natively on chains other than Base?
>
> No. B20 tokens run as Base-native precompiles and exist natively only on Base (chain ID `8453`). Moving a B20 asset to another chain requires a separate bridge contract on Base authorized by the issuer with `MINT_ROLE` and `BURN_ROLE`.

> [accordion] Where can I get approved prospectuses, ISINs, and token icons?
>
> Use the public [Tokenized Stocks API](https://docs.base.org/sdks/tokenized-stocks/overview.md): `GET /v1/tokenized-stocks` returns `isin`, `adgm_isin`, and `icon_url`; `GET /v1/tokenized-stocks/prospectuses` and `GET /v1/tokenized-stocks/prospectus/{ticker}` serve ADGM-approved prospectus PDFs; `GET /v1/tokenized-stocks/images/{symbol}` redirects to the token icon.

> [accordion] Does the Tokenized Stocks API return wallet balances, trade history, or profit and loss?
>
> No. The API provides public reference data only and does not accept wallet addresses. Read balances onchain (`balanceOf` for raw token units, `balanceOfUI` for share equivalents) and track cost basis or P\&L from trade history. See [Wallet Positions and Profit and Loss](https://docs.base.org/sdks/tokenized-stocks/overview.md#wallet-positions-and-profit-and-loss).

## Additional Resources

* [Tokenized Stocks API](https://docs.base.org/sdks/tokenized-stocks/overview.md)
* [B20 Standard](https://docs.base.org/specifications/b20.md)
* [B20 UI Multipliers](https://docs.base.org/specifications/b20/concepts/multipliers.md)
* [B20 Changelog](https://docs.base.org/specifications/b20/changelog.md)
* [Base Standard Library](https://github.com/base/base-std/tree/main)

## Disclaimer

Coinbase tokenized stocks are only available to persons in eligible jurisdictions outside of the U.S.

Inclusion of any third-party protocol or venue is for developer reference only and is not an endorsement, partnership, or warranty. Confirm addresses, feeds, and the token list against official sources before integrating.

Base is open-source, permissionless blockchain infrastructure. Each B20 token is deployed and configured by its issuer, who sets and controls all token parameters and administrative permissions; Base does not configure, administer, or control tokens deployed on the protocol.
