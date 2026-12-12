import { config as loadEnv } from 'dotenv';
import { fileURLToPath } from 'node:url';
import { appendFile, mkdir } from 'node:fs/promises';
import { createPublicClient, createWalletClient, http, type Hex, type PublicClient } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { baseSepolia } from 'viem/chains';
import { loadDeployment } from '@stockline/sdk';

loadEnv({ path: fileURLToPath(new URL('../../../.env', import.meta.url)) });

export const dataDir = fileURLToPath(new URL('../../../.data/', import.meta.url));
export const SELLERS = process.env.SELLERS_URL ?? 'http://localhost:4021';
export const rpc = process.env.BASE_SEPOLIA_RPC_URL ?? 'https://sepolia.base.org';

export const deployment = await loadDeployment('base-sepolia');
export const publicClient = createPublicClient({ chain: baseSepolia, transport: http(rpc) }) as PublicClient;

export function wallet(envKey: 'DEPLOYER_PRIVATE_KEY' | 'AGENT_PRIVATE_KEY' | 'CUSTOMER_PRIVATE_KEY' | 'KEEPER_PRIVATE_KEY' | 'STRESS_AGENT_PRIVATE_KEY') {
  const pk = process.env[envKey];
  if (!pk) throw new Error(`${envKey} missing in .env`);
  const account = privateKeyToAccount(pk as Hex);
  const walletClient = createWalletClient({ account, chain: baseSepolia, transport: http(rpc) });
  return { account, walletClient };
}

/** Append one step to the console feed the web app streams (.data/console.jsonl). */
export async function logStep(run: string, actor: string, kind: string, data: Record<string, unknown> = {}) {
  await mkdir(dataDir, { recursive: true });
  const line = JSON.stringify({ ts: Date.now(), run, actor, kind, ...data }, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));
  await appendFile(`${dataDir}console.jsonl`, line + '\n');
  console.log(`[${actor}] ${kind}`, Object.keys(data).length ? line : '');
}

export const explorer = (hash: string) => `https://sepolia.basescan.org/tx/${hash}`;
