/** Analyst loop: every 15 minutes buy data on credit and publish; every other run a customer buys the report. */
import { runOnce } from './once';
import { buyReport } from './buy-report';

const INTERVAL = Number(process.env.AGENT_INTERVAL_MS ?? 15 * 60_000);
let i = 0;
for (;;) {
  const tickers = ['GOOGLc', 'NVDAc', 'TSLAc'];
  const t = tickers[i % tickers.length];
  try {
    await runOnce(t);
    if (i % 2 === 0) await buyReport(t);
  } catch (e) {
    console.error('loop error', e);
  }
  i++;
  await new Promise((r) => setTimeout(r, INTERVAL));
}
