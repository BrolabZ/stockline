import { x402Client, wrapFetchWithPayment } from '@x402/fetch';
import { ExactEvmScheme } from '@x402/evm/exact/client';
import { encodePacked, keccak256, parseAbi, type Address, type Hex, type PublicClient, type WalletClient } from 'viem';
import type { PrivateKeyAccount } from 'viem/accounts';
import { poolAbi } from './abi';
import type { Deployment } from './deployments';

const erc20 = parseAbi(['function balanceOf(address) view returns (uint256)']);

export type CreditStep =
  | { kind: '402'; url: string; amount: bigint; payTo: Address; network: string }
  | { kind: 'balance'; usdc: bigint; shortfall: bigint }
  | { kind: 'draw_tx'; hash: Hex; amount: bigint; ref: Hex }
  | { kind: 'draw_confirmed'; hash: Hex; block: bigint }
  | { kind: 'paid'; url: string }
  | { kind: 'refused'; reason: string }
  | { kind: 'response'; url: string; status: number };

export type CreditPolicy = {
  /** Max atomic USDC per single paid request (default 2 USDC). */
  maxPerRequest?: bigint;
  /** Max atomic USDC per session (default 10 USDC). */
  maxPerSession?: bigint;
  /** Extra headroom drawn on top of the shortfall, atomic units (default 0). */
  drawBuffer?: bigint;
};

/**
 * Wrap fetch so an agent can pay x402 APIs with a Stockline credit line backed by its tokenized stocks.
 * On a 402 the hook checks network/asset/policy, computes shortfall = price - USDC balance, and if positive
 * calls `drawFor402(shortfall, payTo, ref)` and waits for the receipt before the EIP-3009 signature is made.
 */
export function createCreditFetch(opts: {
  account: PrivateKeyAccount;
  walletClient: WalletClient;
  publicClient: PublicClient;
  deployment: Deployment;
  policy?: CreditPolicy;
  onStep?: (s: CreditStep) => void;
}) {
  const { account, walletClient, publicClient, deployment: d } = opts;
  const step = opts.onStep ?? (() => {});
  const maxPer = opts.policy?.maxPerRequest ?? 2_000_000n;
  const maxSession = opts.policy?.maxPerSession ?? 10_000_000n;
  const buffer = opts.policy?.drawBuffer ?? 0n;
  const network = `eip155:${d.chainId}`;
  let spent = 0n;
  let currentUrl = '';

  const client = new x402Client();
  client.register('eip155:*', new ExactEvmScheme(account));
  client.onBeforePaymentCreation(async ({ selectedRequirements: r }) => {
    const amount = BigInt(r.amount);
    step({ kind: '402', url: currentUrl, amount, payTo: r.payTo as Address, network: r.network });
    const refuse = (reason: string) => {
      step({ kind: 'refused', reason });
      return { abort: true as const, reason };
    };
    if (r.network !== network) return refuse(`wrong network ${r.network}`);
    if (r.asset.toLowerCase() !== d.usdc.toLowerCase()) return refuse(`wrong asset ${r.asset}`);
    if (amount > maxPer) return refuse('per-request limit');
    if (spent + amount > maxSession) return refuse('session limit');

    const usdc = await publicClient.readContract({ address: d.usdc, abi: erc20, functionName: 'balanceOf', args: [account.address] });
    const shortfall = amount > usdc ? amount - usdc + buffer : 0n;
    step({ kind: 'balance', usdc, shortfall });
    if (shortfall > 0n) {
      const ref = keccak256(encodePacked(['string', 'uint256'], [currentUrl, BigInt(Date.now())]));
      try {
        const hash = await walletClient.writeContract({
          account,
          chain: walletClient.chain,
          address: d.pool,
          abi: poolAbi,
          functionName: 'drawFor402',
          args: [shortfall, r.payTo as Address, ref],
        });
        step({ kind: 'draw_tx', hash, amount: shortfall, ref });
        const receipt = await publicClient.waitForTransactionReceipt({ hash });
        if (receipt.status !== 'success') return refuse('draw reverted');
        step({ kind: 'draw_confirmed', hash, block: receipt.blockNumber });
      } catch (e) {
        return refuse(`draw refused by Stockline: ${shortErr(e)}`);
      }
    }
    spent += amount;
  });
  client.onAfterPaymentCreation(async () => step({ kind: 'paid', url: currentUrl }));

  const paid = wrapFetchWithPayment(fetch, client);
  const creditFetch = async (input: string, init?: RequestInit) => {
    currentUrl = input;
    const res = await paid(input, init);
    step({ kind: 'response', url: input, status: res.status });
    return res;
  };
  return { fetch: creditFetch, spent: () => spent };
}

/** Decode the custom error name (e.g. PayeeNotAllowed(0x…)) from a viem error chain. */
export function shortErr(e: unknown): string {
  type ViemLike = { shortMessage?: string; message?: string; cause?: unknown; data?: { errorName?: string; args?: unknown[] } };
  let cur = e as ViemLike | undefined;
  for (let i = 0; cur && i < 8; i++) {
    if (cur.data?.errorName) return `${cur.data.errorName}(${(cur.data.args ?? []).map(String).join(', ')})`;
    cur = cur.cause as ViemLike | undefined;
  }
  const err = e as ViemLike;
  const m = err?.shortMessage ?? err?.message ?? String(e);
  return m.split('\n')[0].slice(0, 240);
}
