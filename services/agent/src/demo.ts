/**
 * Demo switches for the video (Base Sepolia only):
 *   pnpm --filter @stockline/agent demo refuse-payee      # agent draws for a non-allowlisted payee -> PayeeNotAllowed
 *   pnpm --filter @stockline/agent demo over-cap          # draw above the per-draw cap -> PerDrawCapExceeded
 *   pnpm --filter @stockline/agent demo weekend on|off    # testnet session override (CLOSED until reopen)
 *   pnpm --filter @stockline/agent demo pause SYM on|off  # simulate a corporate-action pause on the mock registry
 */
import { keccak256, toHex, type Address } from 'viem';
import { mockRegistryAbi, nextReopen, poolAbi, shortErr } from '@stockline/sdk';
import { deployment as d, explorer, logStep, publicClient, wallet } from './common';

const [cmd, a1, a2] = process.argv.slice(2);
const run = `demo-${Date.now().toString(36)}`;

async function tryDraw(amount: bigint, payee: Address, label: string) {
  const { account, walletClient } = wallet('AGENT_PRIVATE_KEY');
  try {
    await publicClient.simulateContract({ account, address: d.pool, abi: poolAbi, functionName: 'drawFor402', args: [amount, payee, keccak256(toHex(label))] });
    const hash = await walletClient.writeContract({ address: d.pool, abi: poolAbi, functionName: 'drawFor402', args: [amount, payee, keccak256(toHex(label))], chain: walletClient.chain, account });
    await logStep(run, 'analyst', 'draw_ok', { label, link: explorer(hash) });
  } catch (e) {
    await logStep(run, 'stockline', 'draw_refused', { label, reason: shortErr(e) });
  }
}

const admin = wallet('DEPLOYER_PRIVATE_KEY');
const aopts = { chain: admin.walletClient.chain, account: admin.account } as const;

if (cmd === 'refuse-payee') await tryDraw(20_000n, '0x000000000000000000000000000000000000dEaD', 'unknown payee');
else if (cmd === 'over-cap') await tryDraw(5_000_000n, (process.env.VENDOR_ADDRESS ?? admin.account.address) as Address, 'over per-draw cap');
else if (cmd === 'weekend') {
  const on = a1 !== 'off';
  const now = Math.floor(Date.now() / 1000);
  const reopenAt = BigInt(Math.max(nextReopen(now), now + 36 * 3600));
  const hash = await admin.walletClient.writeContract({ ...aopts, address: d.pool, abi: poolAbi, functionName: 'setSessionOverride', args: [on ? 3 : 0, on ? reopenAt : 0n] });
  await publicClient.waitForTransactionReceipt({ hash });
  await logStep(run, 'admin', on ? 'session_override_closed' : 'session_override_cleared', { link: explorer(hash) });
} else if (cmd === 'pause') {
  const asset = d.assets[a1];
  const hash = await admin.walletClient.writeContract({ ...aopts, address: d.registry, abi: mockRegistryAbi, functionName: 'setPaused', args: [asset.token, a2 !== 'off'] });
  await publicClient.waitForTransactionReceipt({ hash });
  await logStep(run, 'admin', a2 !== 'off' ? 'corporate_action_pause' : 'corporate_action_resume', { sym: a1, link: explorer(hash) });
} else {
  console.log('usage: demo refuse-payee | over-cap | weekend on|off | pause SYM on|off');
}
