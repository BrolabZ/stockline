import { base, baseSepolia, type Chain } from 'viem/chains';
import type { Address } from 'viem';

export type AssetDeployment = {
  symbol: string;
  token: Address;
  feed: Address;
  mainnetToken: Address;
  mainnetFeed: Address;
  dailyVolBps: number;
  assetId: number;
};

export type Deployment = {
  network: 'base-sepolia' | 'base';
  chainId: number;
  deployBlock: number;
  admin: Address;
  usdc: Address;
  pool: Address;
  lens: Address;
  registry: Address;
  routerImplementation: Address;
  assets: Record<string, AssetDeployment>;
};

export const chains: Record<Deployment['network'], Chain> = { 'base-sepolia': baseSepolia, base };
export const x402Network = (d: Deployment) => `eip155:${d.chainId}` as const;

/** Load deployments/<network>.json (Node only). The web app imports the JSON directly. */
export async function loadDeployment(network: Deployment['network'] = 'base-sepolia'): Promise<Deployment> {
  const { readFile } = await import('node:fs/promises');
  const { fileURLToPath } = await import('node:url');
  const url = new URL(`../../../deployments/${network}.json`, import.meta.url);
  const raw = JSON.parse(await readFile(fileURLToPath(url), 'utf8'));
  // vm.serializeString nests assets as JSON strings; normalise to objects.
  const assets = typeof raw.assets === 'string' ? JSON.parse(raw.assets) : raw.assets;
  for (const k of Object.keys(assets)) if (typeof assets[k] === 'string') assets[k] = JSON.parse(assets[k]);
  return { ...raw, assets } as Deployment;
}
