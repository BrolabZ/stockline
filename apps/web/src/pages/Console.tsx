import { useEffect, useRef, useState } from 'react';
import { api } from '../lib';

type Line = { ts: number; run: string; actor: string; kind: string; [k: string]: unknown };

const SKIP = new Set(['ts', 'run', 'actor', 'kind', 'link', 'hash', 'tx', 'ref']);

function Detail({ l }: { l: Line }) {
  const parts = Object.entries(l)
    .filter(([k, v]) => !SKIP.has(k) && v !== undefined && typeof v !== 'object')
    .map(([k, v]) => `${k}=${String(v)}`)
    .join('  ');
  const link = (l.link as string) ?? (l.tx ? `https://sepolia.basescan.org/tx/${l.tx}` : undefined);
  return (
    <span>
      <b>{l.kind}</b> {parts} {link && <a href={link} target="_blank" rel="noreferrer">tx↗</a>}
    </span>
  );
}

export function ConsolePage() {
  const [lines, setLines] = useState<Line[]>([]);
  const [msg, setMsg] = useState('');
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    api<Line[]>('/console/recent').then(setLines).catch(() => {});
    const es = new EventSource('/api/console/stream');
    es.onmessage = (e) => setLines((xs) => [...xs.slice(-400), JSON.parse(e.data)]);
    return () => es.close();
  }, []);
  useEffect(() => {
    box.current?.scrollTo({ top: box.current.scrollHeight });
  }, [lines.length]);

  async function runOnce() {
    const r = await fetch('/api/run', { method: 'POST' });
    const j = await r.json();
    setMsg(j.ok ? 'Analyst run started: watch the steps stream in.' : j.reason);
  }

  return (
    <>
      <section>
        <div className="kicker">Live · Base Sepolia</div>
        <h2>The Analyst agent, working on credit</h2>
        <p className="note">
          The Analyst holds GOOGLc and NVDAc, never USDC. Each run it buys a filing summary (FilingDesk, $0.02) and a gap-risk read (GapWatch, $0.01) over x402.
          Every 402 triggers a just-in-time <span className="mono">drawFor402</span> against its stock. It then sells its own note for $0.05; that revenue lands in its
          RevenueRouter and the keeper's <span className="mono">sweep()</span> repays the line.
        </p>
        <div className="row" style={{ marginTop: 10 }}>
          <button className="btn" onClick={runOnce}>Run the Analyst once</button>
          <span className="muted">{msg}</span>
        </div>
      </section>
      <section>
        <div className="console" ref={box}>
          {lines.length === 0 && <div className="t">No runs yet.</div>}
          {lines.map((l, i) => (
            <div className="l" key={i}>
              <span className="t">{new Date(l.ts).toISOString().slice(11, 19)}</span>
              <span className={`who a-${l.actor}`}>{l.actor}</span>
              <Detail l={l} />
            </div>
          ))}
        </div>
      </section>
    </>
  );
}
