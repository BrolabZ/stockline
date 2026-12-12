/**
 * Testnet stress demo for "never liquidate against a frozen feed".
 *
 *   tsx src/stress.ts on   opens a separate test account (not the Analyst), posts 0.1 TSLAc, draws close to the limit,
 *                          then marks the TSLAc mock feed down 55% WITHOUT refreshing its timestamp (the feed stays frozen).
 *                          The account is underwater, and the pool must refuse to liquidate it while the market is closed.
 *   tsx src/stress.ts off  restores the feed to the live mainnet value, repays the debt in full and returns the collateral.
 *
 * Stop the keeper while "on" is active: it mirrors mainnet prices and would undo the markdown within a minute.
 */
import { createPublicClient, erc20Abi, http, parseEther, type Address, type Hex, keccak256, toHex } from 'viem';
import { base } from 'viem/chains';
import { liqStatusText, LIQ_STATUS, mockB20Abi, mockFeedAbi, poolAbi, usd } from '@stockline/sdk';
import { deployment as d, explorer, logStep, publicClient, wallet } from './common';

const admin = wallet('DEPLOYER_PRIVATE_KEY');
const agentW = wallet('STRESS_AGENT_PRIVATE_KEY');
const agent = agentW.account.address;
const vendor = (process.env.VENDOR_ADDRESS ?? admin.account.address) as Address;
const T = d.assets.TSLAc;
const id = BigInt(T.assetId);
const RAW = 10_000_000n; // 0.1 TSLAc
const run = `stress-${Date.now().toString(36)}`;
const feedAbi = [{ type: 'function', name: 'latestRoundData', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint80' }, { type: 'int256' }, { type: 'uint256' }, { type: 'uint256' }, { type: 'uint80' }] }] as const;

async function send(label: string, p: Promise<Hex>) {
  const hash = await p;
  const r = await publicClient.waitForTransactionReceipt({ hash });
  console.log(`${r.status === 'success' ? 'ok ' : 'ERR'} ${label} ${explorer(hash)}`);
  if (r.status !== 'success') throw new Error(label);
  return hash;
}
const A = { chain: admin.walletClient.chain, account: admin.account } as const;
const G = { chain: agentW.walletClient.chain, account: agentW.account } as const;

async function on() {
  if ((await publicClient.getBalance({ address: agent })) < parseEther('0.001'))
    await send('gas -> stress agent', admin.walletClient.sendTransaction({ ...A, to: agent, value: parseEther('0.002') }));
  const owner = (await publicClient.readContract({ address: d.pool, abi: poolAbi, functionName: 'ownerOfAgent', args: [agent] })) as Address;
  if (owner === '0x0000000000000000000000000000000000000000') {
    const mandate = { perDrawCap: 15_000_000n, dailyCap: 15_000_000n, expiry: 0n, allowAnyPayee: false, payees: [vendor] };
    await send('openAccount(stress test)', admin.walletClient.writeContract({ ...A, address: d.pool, abi: poolAbi, functionName: 'openAccount', args: [agent, mandate] }));
  }
  const posted = (await publicClient.readContract({ address: d.pool, abi: poolAbi, functionName: 'collateralOf', args: [agent, id] })) as bigint;
  if (posted < RAW) {
    await send('approve TSLAc', admin.walletClient.writeContract({ ...A, address: T.token, abi: mockB20Abi, functionName: 'approve', args: [d.pool, RAW] }));
    await send('deposit 0.1 TSLAc', admin.walletClient.writeContract({ ...A, address: d.pool, abi: poolAbi, functionName: 'depositCollateral', args: [agent, id, RAW] }));
  }
  const [power] = await publicClient.readContract({ address: d.pool, abi: poolAbi, functionName: 'borrowPowerOf', args: [agent] });
  const debt0 = (await publicClient.readContract({ address: d.pool, abi: poolAbi, functionName: 'debtOf', args: [agent] })) as bigint;
  const amount = ((power * 95n) / 100n - debt0) / 10_000n * 10_000n;
  if (amount > 0n) {
    const ref = keccak256(toHex(`stress:${run}`));
    await send(`draw ${usd(amount)}`, agentW.walletClient.writeContract({ ...G, address: d.pool, abi: poolAbi, functionName: 'drawFor402', args: [amount, vendor, ref] }));
  }
  const [, answer, , updatedAt] = await publicClient.readContract({ address: T.feed, abi: feedAbi, functionName: 'latestRoundData' });
  const marked = (answer * 45n) / 100n;
  await send(`TSLAc feed ${Number(answer) / 1e8} -> ${Number(marked) / 1e8} (timestamp unchanged)`, admin.walletClient.writeContract({ ...A, address: T.feed, abi: mockFeedAbi, functionName: 'setAnswer', args: [marked, updatedAt] }));

  const status = LIQ_STATUS[Number(await publicClient.readContract({ address: d.pool, abi: poolAbi, functionName: 'liquidationStatus', args: [agent] }))];
  const debt = (await publicClient.readContract({ address: d.pool, abi: poolAbi, functionName: 'debtOf', args: [agent] })) as bigint;
  await logStep(run, 'stockline', 'stress_markdown', { sym: 'TSLAc', nav: Number(marked) / 1e8, debt: usd(debt), status });
  let reason = 'unexpected: auction would start';
  try {
    await publicClient.simulateContract({ account: admin.account, address: d.pool, abi: poolAbi, functionName: 'startAuction', args: [agent, id, false] });
  } catch (e) {
    let c: any = e;
    while (c && !c.data?.errorName) c = c.cause;
    reason = c?.data?.errorName ?? String((e as Error).message).slice(0, 80);
  }
  await logStep(run, 'liquidator', 'liquidation_refused', { agent, status: liqStatusText[status as keyof typeof liqStatusText], reason });
  console.log(`stress agent ${agent}: debt ${usd(debt)}, status ${status}, startAuction -> ${reason}`);
}

async function off() {
  const mainnet = createPublicClient({ chain: base, transport: http(process.env.BASE_RPC_URL) });
  const [, answer, , updatedAt] = await mainnet.readContract({ address: T.mainnetFeed, abi: feedAbi, functionName: 'latestRoundData' });
  const block = await publicClient.getBlock();
  await send('restore TSLAc feed to mainnet', admin.walletClient.writeContract({ ...A, address: T.feed, abi: mockFeedAbi, functionName: 'setAnswer', args: [answer, updatedAt > block.timestamp ? block.timestamp : updatedAt] }));
  const debt = (await publicClient.readContract({ address: d.pool, abi: poolAbi, functionName: 'debtOf', args: [agent] })) as bigint;
  if (debt > 0n) {
    const pay = debt + 10_000n; // interest accrues between read and repay; the pool caps repayment at the debt
    const bal = await publicClient.readContract({ address: d.usdc, abi: erc20Abi, functionName: 'balanceOf', args: [agent] });
    if (bal < pay) await send('top up interest', admin.walletClient.writeContract({ ...A, address: d.usdc, abi: erc20Abi, functionName: 'transfer', args: [agent, pay - bal] }));
    await send('approve USDC', agentW.walletClient.writeContract({ ...G, address: d.usdc, abi: erc20Abi, functionName: 'approve', args: [d.pool, pay] }));
    await send(`repay ${usd(debt, 4)}`, agentW.walletClient.writeContract({ ...G, address: d.pool, abi: poolAbi, functionName: 'repay', args: [agent, pay] }));
  }
  const posted = (await publicClient.readContract({ address: d.pool, abi: poolAbi, functionName: 'collateralOf', args: [agent, id] })) as bigint;
  if (posted > 0n) await send('withdraw TSLAc to owner', admin.walletClient.writeContract({ ...A, address: d.pool, abi: poolAbi, functionName: 'withdrawCollateral', args: [agent, id, posted, admin.account.address] }));
  await logStep(run, 'stockline', 'stress_restored', { sym: 'TSLAc', nav: Number(answer) / 1e8 });
}

const mode = process.argv[2];
if (mode === 'on') await on();
else if (mode === 'off') await off();
else console.log('usage: tsx src/stress.ts on|off');
