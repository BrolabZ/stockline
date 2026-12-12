import { useEffect, useState } from 'react';
import { useReducedMotion } from 'motion/react';
import { short, useApi } from '../lib';

type Line = { ts: number; run: string; actor: string; kind: string; url?: string; usd?: string; amount?: string; payTo?: string; hash?: string; link?: string; status?: number; debtAfter?: string; tier?: number };
type Run = { quote: Line; draw: Line; response: Line; sweep: Line };

const kind = (line: Line) => line.kind.replace(/^x402:/, '');
const money = (line?: Line, fallback = '$0.02') => line?.usd ? `$${Number(line.usd.replace(/[$,]/g, '')).toFixed(2)}` : line?.amount ? `$${(Number(line.amount) / 1e6).toFixed(2)}` : fallback;
const path = (url?: string) => {
  if (!url) return '/filingdesk/NVDAc';
  try { return new URL(url).pathname; } catch { return url; }
};
const safeLink = (link?: string, hash?: string) => {
  if (link?.startsWith('https://sepolia.basescan.org/tx/')) return link;
  return hash?.startsWith('0x') ? `https://sepolia.basescan.org/tx/${hash}` : undefined;
};
const relative = (ts: number) => {
  const seconds = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (seconds < 60) return 'just now';
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  return `${Math.floor(seconds / 86400)}d ago`;
};

function latestComplete(lines: Line[]): Run | null {
  const runs = [...new Set(lines.filter((l) => l.actor === 'analyst' && kind(l) === '402').map((l) => l.run))].reverse();
  const sweep = [...lines].reverse().find((l) => l.actor === 'keeper' && l.kind === 'sweep' && l.run.startsWith('buy-'));
  if (!sweep) return null;
  for (const run of runs) {
    const steps = lines.filter((l) => l.run === run && l.actor === 'analyst');
    const quotes = steps.filter((l) => kind(l) === '402');
    const preferred = [...quotes].reverse().sort((a, b) => Number(path(b.url).includes('/filingdesk/')) - Number(path(a.url).includes('/filingdesk/')));
    for (const quote of preferred) {
      const after = steps.filter((l) => l.ts >= quote.ts);
      const nextQuote = after.find((l) => l.ts > quote.ts && kind(l) === '402');
      const segment = nextQuote ? after.filter((l) => l.ts < nextQuote.ts) : after;
      const draw = segment.find((l) => kind(l) === 'draw_tx');
      const response = segment.find((l) => kind(l) === 'response' && l.status === 200);
      if (draw && response) return { quote, draw, response, sweep };
    }
  }
  return null;
}

export function Pipeline() {
  const { data } = useApi<Line[]>('/console/recent', 15_000);
  const reduced = useReducedMotion();
  const [active, setActive] = useState(0);
  const run = data ? latestComplete(data) : null;
  useEffect(() => {
    if (reduced) return;
    const timer = window.setTimeout(() => setActive((n) => n === 4 ? 0 : n + 1), active === 4 ? 3000 : 1400);
    return () => window.clearTimeout(timer);
  }, [active, reduced]);

  const quote = run?.quote;
  const draw = run?.draw;
  const sweep = run?.sweep;
  const tx = safeLink(draw?.link, draw?.hash);
  const sweepDebt = sweep?.debtAfter ? `$${Number(sweep.debtAfter.replace(/[$,]/g, '')).toFixed(2)}` : '$0.00';
  const stage = (index: number) => reduced || index < active ? 'complete' : index === active ? 'active' : 'pending';
  return (
    <div className="pipeline" aria-label="Stockline payment and repayment pipeline">
      <div className="pipeline-header"><span>STOCKLINE / PAYMENT FLOW</span><span className="pipeline-live">{run ? `LAST LIVE RUN · ${relative(quote!.ts)}` : <span className="tag">example</span>}</span></div>
      <div className="pipeline-steps">
        <span className={`pipeline-travel ${reduced ? 'at-end' : ''}`} style={reduced ? undefined : { top: `${33 + Math.min(active, 3) * 91}px` }} />
        <div className={`pipeline-step ${stage(0)}`}><span className="pipeline-node" /><div className="pipeline-step-head"><span>01 · 402 PAYMENT REQUIRED</span>{stage(0) === 'complete' && <span className="done-chip">● done</span>}</div><div className="pipeline-main">GET {path(quote?.url)}</div><div className="pipeline-detail"><strong>{money(quote)}</strong><span>payee {short(quote?.payTo || '0xb0124de7A3B32DF711D4a377d0723f4A5E91cE97')}</span></div></div>
        <div className={`pipeline-step ${stage(1)}`}><span className="pipeline-node" /><div className="pipeline-step-head"><span>02 · drawFor402()</span>{stage(1) === 'complete' && <span className="done-chip">● done</span>}</div><div className="pipeline-main">shortfall {money(draw)} → drawn</div><div className="pipeline-detail"><a href={tx ?? 'https://sepolia.basescan.org/tx/0xbf66b5635f3a0dd3706881e1da89093a374485dc7f67b1ff3836faa646944df5'} target="_blank" rel="noreferrer">tx {short(draw?.hash ?? '0xbf66b5635f3a0dd3706881e1da89093a374485dc7f67b1ff3836faa646944df5')} ↗</a></div></div>
        <div className={`pipeline-step ${stage(2)}`}><span className="pipeline-node" /><div className="pipeline-step-head"><span>03 · PAID</span>{stage(2) === 'complete' && <span className="done-chip">● done</span>}</div><div className="pipeline-main">x402 settled · 200 OK</div><div className="pipeline-detail">API response received</div></div>
        <div className={`pipeline-step ${stage(3)}`}><span className="pipeline-node" /><div className="pipeline-step-head"><span>04 · sweep()</span>{stage(3) === 'complete' && <span className="done-chip">● done</span>}</div><div className="pipeline-main">revenue $0.05 → debt {sweepDebt}</div><div className="pipeline-detail">{sweep?.link && safeLink(sweep.link) ? <a href={sweep.link} target="_blank" rel="noreferrer">tier {sweep.tier ?? 1} · sweep tx ↗</a> : <span>tier 1 · clean cycle</span>}</div></div>
      </div>
      <div className="pipeline-footer"><span>COLLATERAL STAYS INVESTED</span><span>BASE SEPOLIA ↗</span></div>
    </div>
  );
}
