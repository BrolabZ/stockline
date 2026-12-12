/** Analyst loop: every 15 minutes buy data on credit and publish; every other run a customer buys the report. */
import { runOnce } from './once';
import { buyReport } from './buy-report';

const INTERVAL = Number(process.env.AGENT_INTERVAL_MS ?? 15 * 60_000);
const STOP_AT = process.env.AGENT_STOP_AT ? Date.parse(process.env.AGENT_STOP_AT) : Infinity;
if (!Number.isFinite(INTERVAL) || INTERVAL <= 0) throw new Error('AGENT_INTERVAL_MS must be a positive number');
if (Number.isNaN(STOP_AT)) throw new Error('AGENT_STOP_AT must be an ISO date-time');
let i = 0;
while (Date.now() < STOP_AT) {
  const tickers = ['GOOGLc', 'NVDAc', 'TSLAc'];
  const t = tickers[i % tickers.length];
  try {
    await runOnce(t);
    if (i % 2 === 0) await buyReport(t);
  } catch (e) {
    console.error('loop error', e);
  }
  i++;
  const wait = Math.min(INTERVAL, STOP_AT - Date.now());
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
}
