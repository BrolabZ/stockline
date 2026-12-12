/**
 * Keeper (every 60 s):
 *  1. Mirror the live Base MAINNET Coinbase NAV feeds into the Sepolia mock feeds, copying both the answer and
 *     the mainnet `updatedAt`. When the real feed freezes for the weekend, the testnet feed freezes too.
 *  2. Poke assets (records corporate-action pauses) and sweep RevenueRouters holding > $0.01.
 *  3. For every account, read liquidationStatus and act only when the contract would allow it; log refusals.
 */
import { config as loadEnv } from 'dotenv';
import { fileURLToPath } from 'node:url';
import { appendFile, mkdir } from 'node:fs/promises';
import { createPublicClient, createWalletClient, erc20Abi, http, parseAbi, type Address, type Hex, type PublicClient } from "viem";
import { privateKeyToAccount } from 'viem/accounts';
import { base, baseSepolia } from 'viem/chains';
import { LIQ_STATUS, loadDeployment, mockFeedAbi, poolAbi, readAgents, routerAbi } from '@stockline/sdk';

loadEnv({ path: fileURLToPath(new URL('../../../.env', import.meta.url)) });
const dataDir = fileURLToPath(new URL('../../../.data/', import.meta.url));
const d = await loadDeployment('base-sepolia');
const account = privateKeyToAccount(process.env.KEEPER_PRIVATE_KEY as Hex);
const sepolia = createPublicClient({ chain: baseSepolia, transport: http(process.env.BASE_SEPOLIA_RPC_URL) });
const mainnet = createPublicClient({ chain: base, transport: http(process.env.BASE_RPC_URL) });
const wallet = createWalletClient({ account, chain: baseSepolia, transport: http(process.env.BASE_SEPOLIA_RPC_URL) });
const feedAbi = parseAbi(['function latestRoundData() view returns (uint80,int256,uint256,uint256,uint80)']);
const ONCE = process.argv.includes('--once');

async function log(kind: string, data: Record<string, unknown> = {}) {
  await mkdir(dataDir, { recursive: true });
  const line = JSON.stringify({ ts: Date.now(), run: 'keeper', actor: 'keeper', kind, ...data }, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));
  await appendFile(`${dataDir}console.jsonl`, line + '\n');
  console.log(line);
}

async function tick() {
  for (const [sym, a] of Object.entries(d.assets)) {
    const [, answer, , updatedAt] = await mainnet.readContract({ address: a.mainnetFeed, abi: feedAbi, functionName: 'latestRoundData' });
    const [, mockAnswer, , mockUpdated] = await sepolia.readContract({ address: a.feed, abi: feedAbi, functionName: 'latestRoundData' });
    if (updatedAt > mockUpdated || answer !== mockAnswer) {
      // Sepolia block time may lag mainnet slightly; never write a future timestamp.
      const block = await sepolia.getBlock();
      const ts = updatedAt > block.timestamp ? block.timestamp : updatedAt;
      const hash = await wallet.writeContract({ address: a.feed, abi: mockFeedAbi, functionName: 'setAnswer', args: [answer, ts] });
      await sepolia.waitForTransactionReceipt({ hash });
      await log('mirror_feed', { sym, nav: Number(answer) / 1e8, mainnetUpdatedAt: Number(updatedAt), tx: hash });
    }
    const paused = await sepolia.readContract({ address: d.pool, abi: poolAbi, functionName: 'assetState', args: [BigInt(a.assetId)] });
    if (paused.paused) {
      const hash = await wallet.writeContract({ address: d.pool, abi: poolAbi, functionName: 'pokeAsset', args: [BigInt(a.assetId)] });
      await log('poke_paused_asset', { sym, tx: hash });
    }
  }

  for (const agent of await readAgents(sepolia as unknown as PublicClient, d)) {
    const router = (await sepolia.readContract({ address: d.pool, abi: poolAbi, functionName: 'routerOf', args: [agent] })) as Address;
    const bal = await sepolia.readContract({ address: d.usdc, abi: erc20Abi, functionName: 'balanceOf', args: [router] });
    if (bal > 10_000n) {
      const hash = await wallet.writeContract({ address: router, abi: routerAbi, functionName: 'sweep' });
      await sepolia.waitForTransactionReceipt({ hash });
      await log('sweep', { agent, amount: Number(bal) / 1e6, tx: hash });
    }
    const status = LIQ_STATUS[Number(await sepolia.readContract({ address: d.pool, abi: poolAbi, functionName: 'liquidationStatus', args: [agent] }))];
    if (status === 'LIQUIDATABLE') await log('liquidation_allowed', { agent, note: 'auction can start: market open and fresh print after reopen' });
    else if (status !== 'HEALTHY') await log('liquidation_refused', { agent, reason: status });
  }
}

do {
  try {
    await tick();
  } catch (e) {
    console.error('keeper tick failed', (e as Error).message);
  }
  if (!ONCE) await new Promise((r) => setTimeout(r, 60_000));
} while (!ONCE);
