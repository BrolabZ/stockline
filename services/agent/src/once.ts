/**
 * One Analyst run: buy data from FilingDesk + GapWatch on Stockline credit, write a research note,
 * publish it behind the Analyst's own x402 endpoint (payTo = its RevenueRouter).
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { createCreditFetch, readAccount, usd, sessionName } from '@stockline/sdk';
import { dataDir, deployment, explorer, logStep, publicClient, SELLERS, wallet } from './common';

export async function runOnce(tickerArg?: string) {
  const run = `run-${Date.now().toString(36)}`;
  const { account, walletClient } = wallet('AGENT_PRIVATE_KEY');
  const tickers = Object.keys(deployment.assets);
  const ticker = tickerArg ?? tickers[Math.floor(Date.now() / 900_000) % tickers.length];

  const before = await readAccount(publicClient, deployment, account.address);
  await logStep(run, 'analyst', 'start', {
    ticker,
    debt: usd(before.debt, 4),
    borrowPower: usd(before.borrowPower),
    session: sessionName(before.session),
    tier: before.tier,
  });

  const credit = createCreditFetch({
    account,
    walletClient,
    publicClient,
    deployment,
    onStep: (s) => {
      const extra: Record<string, unknown> = { ...s };
      if (s.kind === 'draw_tx') extra.link = explorer(s.hash);
      if ('amount' in s) extra.usd = usd(s.amount as bigint, 4);
      void logStep(run, 'analyst', `x402:${s.kind}`, extra);
    },
  });

  const buy = async (path: string) => {
    const res = await credit.fetch(`${SELLERS}${path}`);
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`${path} -> HTTP ${res.status} ${JSON.stringify(body).slice(0, 200)}`);
    return body as Record<string, any>;
  };

  let published = false;
  try {
    const filing = await buy(`/filingdesk/${ticker}`);
    const gap = await buy(`/gapwatch/${ticker}`);
    const lines = [
      `${filing.name} (${ticker}) — Stockline Analyst note`,
      `NAV $${Number(gap.navUsd).toFixed(2)} on the Base mainnet Coinbase feed, last print ${Math.round(gap.feedAgeSeconds / 60)} min ago.`,
      `Session: ${gap.session}. ${gap.session === 'CLOSED' ? `Feeds resume ${gap.feedsResumeAt}; weekend gap buffer ${(gap.gapBufferBps / 100).toFixed(2)}% at ${gap.dailyVolBps / 100}% daily vol.` : 'Market open: no gap buffer.'}`,
      `Corporate actions: ${filing.note}. ERC-8056 multiplier ${filing.multiplier}.`,
      `Position read: collateral-friendly only while the feed is fresh; size draws to the reopen LTV, not the Friday close.`,
    ];
    const report = { ticker, title: lines[0], body: lines.slice(1), sources: { filing, gap }, writtenAt: new Date().toISOString(), writer: account.address };
    await mkdir(`${dataDir}reports`, { recursive: true });
    await writeFile(`${dataDir}reports/${ticker}.json`, JSON.stringify(report, null, 2));
    await logStep(run, 'analyst', 'report_published', { ticker, endpoint: `${SELLERS}/analyst/report/${ticker}`, price: '$0.05' });
    published = true;
  } catch (e) {
    await logStep(run, 'analyst', 'error', { message: (e as Error).message.slice(0, 300) });
  }

  const after = await readAccount(publicClient, deployment, account.address);
  await logStep(run, 'analyst', 'end', { debt: usd(after.debt, 4), borrowPower: usd(after.borrowPower), spent: usd(credit.spent(), 4) });
  return published ? run : undefined;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await runOnce(process.argv[2]);
}
