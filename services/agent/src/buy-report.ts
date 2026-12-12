/**
 * A paying customer buys the Analyst's report with its own USDC (plain x402), the USDC lands in the Analyst's
 * RevenueRouter, then the keeper calls sweep(): debt repaid first, remainder forwarded to the owner.
 */
import { x402Client, wrapFetchWithPayment } from '@x402/fetch';
import { ExactEvmScheme } from '@x402/evm/exact/client';
import { readAccount, routerAbi, poolAbi, usd } from '@stockline/sdk';
import type { Address } from 'viem';
import { readdir, stat } from 'node:fs/promises';
import { dataDir, deployment, explorer, logStep, publicClient, SELLERS, wallet } from './common';

/** The most recently written report, so the customer buys something that exists. */
async function latestReport(): Promise<string | undefined> {
  const files = await readdir(`${dataDir}reports`).catch(() => [] as string[]);
  const withTime = await Promise.all(files.filter((f) => f.endsWith('.json')).map(async (f) => ({ t: f.slice(0, -5), m: (await stat(`${dataDir}reports/${f}`)).mtimeMs })));
  return withTime.sort((a, b) => b.m - a.m)[0]?.t;
}

export async function buyReport(ticker?: string) {
  const run = `buy-${Date.now().toString(36)}`;
  const customer = wallet('CUSTOMER_PRIVATE_KEY');
  const keeper = wallet('KEEPER_PRIVATE_KEY');
  const agent = wallet('AGENT_PRIVATE_KEY').account.address;
  const t = ticker ?? (await latestReport()) ?? Object.keys(deployment.assets)[0];

  const client = new x402Client();
  client.register('eip155:*', new ExactEvmScheme(customer.account));
  client.onAfterPaymentCreation(async () => void logStep(run, 'customer', 'x402:paid', { ticker: t, price: '$0.05' }));
  const pay = wrapFetchWithPayment(fetch, client);
  const res = await pay(`${SELLERS}/analyst/report/${t}`);
  await logStep(run, 'customer', 'report_received', { status: res.status, ticker: t });
  if (!res.ok) throw new Error(`Report purchase returned HTTP ${res.status}`);

  const router = (await publicClient.readContract({ address: deployment.pool, abi: poolAbi, functionName: 'routerOf', args: [agent] })) as Address;
  // The facilitator settles asynchronously relative to our response; give it a moment.
  await new Promise((r) => setTimeout(r, 4000));
  const hash = await keeper.walletClient.writeContract({ address: router, abi: routerAbi, functionName: 'sweep', chain: keeper.walletClient.chain, account: keeper.account });
  await publicClient.waitForTransactionReceipt({ hash });
  const acct = await readAccount(publicClient, deployment, agent);
  await logStep(run, 'keeper', 'sweep', { link: explorer(hash), debtAfter: usd(acct.debt, 4), tier: acct.tier, cleanCycles: acct.cleanCycles });
  return run;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await buyReport(process.argv[2]);
}
