/**
 * One-time setup after DeploySepolia: fund helper wallets with gas, seed pool liquidity, open the Analyst's
 * credit account (owner = deployer) with a mandate, post GOOGLc + NVDAc collateral.
 */
import { erc20Abi, parseEther, type Address } from 'viem';
import { mockB20Abi, poolAbi, readAccount, usd } from '@stockline/sdk';
import { deployment as d, explorer, publicClient, wallet } from './common';

const admin = wallet('DEPLOYER_PRIVATE_KEY');
const agent = wallet('AGENT_PRIVATE_KEY').account.address;
const keeper = wallet('KEEPER_PRIVATE_KEY').account.address;
const customer = wallet('CUSTOMER_PRIVATE_KEY').account.address;
const vendor = (process.env.VENDOR_ADDRESS ?? admin.account.address) as Address;
const w = admin.walletClient;
const opts = { chain: w.chain, account: admin.account } as const;

async function send(label: string, p: Promise<`0x${string}`>) {
  const hash = await p;
  const r = await publicClient.waitForTransactionReceipt({ hash });
  console.log(`${r.status === 'success' ? 'ok ' : 'ERR'} ${label} ${explorer(hash)}`);
  if (r.status !== 'success') throw new Error(label);
}

for (const [who, eth] of [
  [agent, '0.004'],
  [keeper, '0.004'],
  [customer, '0.001'],
] as const) {
  const bal = await publicClient.getBalance({ address: who });
  if (bal < parseEther(eth) / 2n) await send(`gas -> ${who}`, w.sendTransaction({ ...opts, to: who, value: parseEther(eth) }));
}

const custUsdc = await publicClient.readContract({ address: d.usdc, abi: erc20Abi, functionName: 'balanceOf', args: [customer] });
if (custUsdc < 500_000n) await send('USDC $1 -> customer', w.writeContract({ ...opts, address: d.usdc, abi: erc20Abi, functionName: 'transfer', args: [customer, 1_000_000n] }));

const usdcBal = await publicClient.readContract({ address: d.usdc, abi: erc20Abi, functionName: 'balanceOf', args: [admin.account.address] });
const supply = usdcBal > 2_000_000n ? usdcBal - 2_000_000n : 0n;
if (supply > 0n) {
  await send('approve USDC', w.writeContract({ ...opts, address: d.usdc, abi: erc20Abi, functionName: 'approve', args: [d.pool, supply] }));
  await send(`supply ${usd(supply)}`, w.writeContract({ ...opts, address: d.pool, abi: poolAbi, functionName: 'deposit', args: [supply, admin.account.address] }));
}

const owner = (await publicClient.readContract({ address: d.pool, abi: poolAbi, functionName: 'ownerOfAgent', args: [agent] })) as Address;
if (owner === '0x0000000000000000000000000000000000000000') {
  const mandate = { perDrawCap: 2_000_000n, dailyCap: 10_000_000n, expiry: 0n, allowAnyPayee: false, payees: [vendor] };
  await send('openAccount(Analyst)', w.writeContract({ ...opts, address: d.pool, abi: poolAbi, functionName: 'openAccount', args: [agent, mandate] }));
}

for (const [sym, raw] of [
  ['GOOGLc', 200_000_000n],
  ['NVDAc', 300_000_000n],
] as const) {
  const a = d.assets[sym];
  const posted = await publicClient.readContract({ address: d.pool, abi: poolAbi, functionName: 'collateralOf', args: [agent, BigInt(a.assetId)] });
  if (posted > 0n) continue;
  await send(`approve ${sym}`, w.writeContract({ ...opts, address: a.token, abi: mockB20Abi, functionName: 'approve', args: [d.pool, raw] }));
  await send(`deposit ${sym}`, w.writeContract({ ...opts, address: d.pool, abi: poolAbi, functionName: 'depositCollateral', args: [agent, BigInt(a.assetId), raw] }));
}

const v = await readAccount(publicClient, d, agent);
console.log(`Analyst ${agent}: borrowPower ${usd(v.borrowPower)} (open ${usd(v.borrowPowerOpen)}), router ${v.router}, session ${v.session}`);
