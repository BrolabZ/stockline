/** Analyst loop: buy data on credit, publish, then sell the report so each run can close a clean cycle. */
import { runOnce } from './once';
import { buyReport } from './buy-report';

const INTERVAL = Number(process.env.AGENT_INTERVAL_MS ?? 15 * 60_000);
const STOP_AT = process.env.AGENT_STOP_AT ? Date.parse(process.env.AGENT_STOP_AT) : Infinity;
const MAX_RUNS = process.env.AGENT_MAX_RUNS ? Number(process.env.AGENT_MAX_RUNS) : Infinity;
if (!Number.isFinite(INTERVAL) || INTERVAL <= 0) throw new Error('AGENT_INTERVAL_MS must be a positive number');
if (Number.isNaN(STOP_AT)) throw new Error('AGENT_STOP_AT must be an ISO date-time');
if (MAX_RUNS !== Infinity && (!Number.isInteger(MAX_RUNS) || MAX_RUNS <= 0)) throw new Error('AGENT_MAX_RUNS must be a positive integer');
let i = 0;
while (Date.now() < STOP_AT && i < MAX_RUNS) {
  const tickers = ['GOOGLc', 'NVDAc', 'TSLAc'];
  const t = tickers[i % tickers.length];
  try {
    const published = await runOnce(t);
    if (published) await buyReport(t);
  } catch (e) {
    console.error('loop error', e);
  }
  i++;
  if (i >= MAX_RUNS) break;
  const wait = Math.min(INTERVAL, STOP_AT - Date.now());
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
}
