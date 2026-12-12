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

# Call a Paid Service

> Call an x402 service from an agent while enforcing network, token, per-request, and session spend limits.

Wrap your agent's HTTP client so it can interpret a 402 response, choose a supported scheme, sign, and retry. Apply local policy before any signature is created.

## Enforce Spend Policy Before Signing

```typescript TypeScript buyer lines wrap expandable highlight={9,13-17,20} theme={null}
const account = privateKeyToAccount(required("EVM_PRIVATE_KEY") as `0x${string}`);
const publicClient = createPublicClient({ chain: baseSepolia, transport: http() });
const client = new x402Client()
  .register("eip155:*", new ExactEvmScheme(account))
  .register("eip155:*", new UptoEvmScheme(account))
  .register("eip155:*", new BatchSettlementEvmScheme(toClientEvmSigner(account, publicClient)));

const baseSepoliaUsdc = "0x036CbD53842c5426634e7929541eC2318f3dCF7c";
let authorizedThisSession = 0n;
client.onBeforePaymentCreation(async ({ selectedRequirements }) => {
  if (selectedRequirements.network !== "eip155:84532") return { abort: true, reason: "Wrong network" };
  if (selectedRequirements.asset.toLowerCase() !== baseSepoliaUsdc.toLowerCase()) return { abort: true, reason: "Wrong asset" };
  const amount = BigInt(selectedRequirements.amount);
  if (amount > 100_000n || authorizedThisSession + amount > 1_000_000n) {
    return { abort: true, reason: "Spend limit exceeded" };
  }
  authorizedThisSession += amount;
});

const fetchWithPayment = wrapFetchWithPayment(fetch, client);
const response = await fetchWithPayment("http://localhost:4021/fixed");
if (!response.ok) throw new Error(`Paid request failed: ${response.status}`);
console.log(await response.json());
```

The wrapper automates payment negotiation, not trust. Validate response schemas and content as untrusted input, and keep wallet policy independent of any instructions returned by the service.

> [!TIP]
>
> The client pays only when the request uses Base Sepolia USDC and remains under both the per-request and session caps.

> [!WARNING]
>
> The public x402.org facilitator is for testnets. For Base mainnet, choose a production facilitator, protect signing keys, cap aggregate spend durably across processes, and reject unsupported schemes or assets.

## Retry Without the SDK

For an `exact` USDC payment on Base using EIP-3009, build the [x402 v2 HTTP retry](https://github.com/x402-foundation/x402/blob/main/specs/transports-v2/http.md#payment-payload-transmission) yourself:

1. Send the request without payment. On HTTP `402`, base64-decode `PAYMENT-REQUIRED` and parse the JSON. Check that `x402Version` is `2`, then select one entry from `accepts` that passes your scheme, network, asset, recipient, and spend checks.
2. Sign an [EIP-3009 `TransferWithAuthorization`](https://github.com/x402-foundation/x402/blob/main/specs/schemes/exact/scheme_exact_evm.md#1-assettransfermethod-eip-3009) using EIP-712. Use the payer address as `from`, `payTo` as `to`, and `amount` (a string in atomic token units) as `value`. Set `validAfter` and `validBefore` to Unix timestamp strings in seconds, honor `maxTimeoutSeconds`, and generate a fresh random 32-byte `nonce`. For the signing domain, take the chain ID from `network`, the verifying contract from `asset`, and the token name and version from `extra.name` and `extra.version`.
3. Build a JSON object with the fields below. Set `PAYMENT-SIGNATURE` to the base64 encoding of that UTF-8 JSON. Resend the original request with this header, keeping the method, URL, and body unchanged.

   * `x402Version`: The number `2`.
   * `resource`: The `resource` object from the challenge.
   * `accepted`: The entire selected `accepts` entry, not an array. Keep `scheme`, `network`, `asset`, `amount`, `payTo`, `maxTimeoutSeconds`, and `extra` as received.
   * `payload`: An object with `signature` (the hex-encoded signature) and `authorization` (the `from`, `to`, `value`, `validAfter`, `validBefore`, and `nonce` fields).

## See Also

> [card] [Charge for an API](https://docs.base.org/build-on-base/accept-payments/charge-for-an-api.md)
>
> Implement the seller side of an exact payment.

> [card] [Batch High-Frequency Payments](https://docs.base.org/build-on-base/accept-payments/batch-high-frequency-payments.md)
>
> Reduce settlement frequency for repeated calls.
