import type { Address, PublicClient } from 'viem';
import { lensAbi, poolAbi } from './abi';
import type { Deployment } from './deployments';

export const usd = (atomic: bigint | number, dp = 2) => `$${(Number(atomic) / 1e6).toFixed(dp)}`;
export const price8 = (p: bigint | number) => Number(p) / 1e8;

export async function readAccount(pc: PublicClient, d: Deployment, agent: Address) {
  return pc.readContract({ address: d.lens, abi: lensAbi, functionName: 'accountView', args: [d.pool, agent] });
}

export async function readMarket(pc: PublicClient, d: Deployment) {
  return pc.readContract({ address: d.lens, abi: lensAbi, functionName: 'marketView', args: [d.pool] });
}

export async function readAgents(pc: PublicClient, d: Deployment): Promise<Address[]> {
  const n = await pc.readContract({ address: d.pool, abi: poolAbi, functionName: 'agentCount' });
  const out: Address[] = [];
  for (let i = 0n; i < n; i++) out.push(await pc.readContract({ address: d.pool, abi: poolAbi, functionName: 'agents', args: [i] }));
  return out;
}
