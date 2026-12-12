import { useEffect, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Session, ltvFor, nextReopen, nextRegularOpen, session, sessionName } from '@stockline/sdk';
import { ago, baseAddr, countdown, pct, useApi, useNow, usd, type MarketView, type Stats } from '../lib';
import { CountUp } from '../components/CountUp';
import { Marquee } from '../components/Marquee';
import { Pipeline } from '../components/Pipeline';
import { Reveal } from '../components/Reveal';
import { Toasts } from '../components/Toasts';

// 1-day volatility (bps) used for the gap buffer; mirrors the pool parameters in AGENTS.md.
export const VOL: Record<string, number> = {
  NVDAc: 320, TSLAc: 400, MSTRc: 550, SNDKc: 500, CRCLc: 600, ANTc: 450, SPCXc: 450, INTCc: 300,
  AMZNc: 220, GOOGLc: 200, METAc: 230, MSFTc: 160, AAPLc: 160,
};

type FeedRow = { symbol: string; name: string; token: string; feed: string; nav: number; updatedAt: number };

export function MarketClock() {
  const now = useNow();
  const s = session(now);
  const reopen = nextReopen(now);
  const open = nextRegularOpen(now);
  const closed = s === Session.CLOSED;
  return (
    <div className={`clock ${closed ? 'closed' : ''}`}>
      <div className="state">
        <span className={`dot ${closed ? 'amber' : 'live'}`} /> US EQUITY SESSION · {sessionName(s)}
      </div>
      {closed ? (
        <>
          <div className="big">{countdown(reopen - now)}</div>
          <div className="sub">until the Coinbase NAV feeds resume (Sun 20:00 ET). Until then every feed is frozen, borrowing power carries a gap buffer, and <b>Stockline refuses to liquidate</b>.</div>
        </>
      ) : (
        <>
          <div className="big">{s === Session.REGULAR ? 'OPEN' : 'EXTENDED'}</div>
          <div className="sub">
            {s === Session.REGULAR ? 'Regular hours. Feeds update on 0.5% moves or every 24 h; full LTV.' : `24/5 feeds may still move; LTV −3%. Regular open in ${countdown(open - now)}.`}
          </div>
        </>
      )}
      <div className="sub mono" style={{ marginTop: 10 }}>{new Date(now * 1000).toUTCString()}</div>
    </div>
  );
}

export function StatStrip() {
  const { data: st } = useApi<Stats>('/stats', 15_000);
  const { data: m } = useApi<MarketView>('/market', 15_000);
  const cells: [string, string][] = [
    ['Agent accounts', String(st?.accounts ?? '–')],
    ['Credit draws', String(st?.draws ?? '–')],
    ['USDC drawn', st ? `$${st.drawnUsd.toFixed(2)}` : '–'],
    ['USDC repaid', st ? `$${st.repaidUsd.toFixed(2)}` : '–'],
    ['Clean cycles', String(st?.cleanCycles ?? '–')],
    ['Pool liquidity', m ? usd(m.cash) : '–'],
  ];
  return (
    <div className="stats">
      {cells.map(([k, v]) => (
        <div key={k}><div className="v"><CountUp value={v} /></div><div className="k">{k}</div></div>
      ))}
    </div>
  );
}

export function Home() {
  const reduced = useReducedMotion();
  const [wordIndex, setWordIndex] = useState(0);
  useEffect(() => {
    if (reduced) return;
    const timer = window.setInterval(() => setWordIndex((i) => (i + 1) % 3), 2400);
    return () => window.clearInterval(timer);
  }, [reduced]);
  const words = ['working', 'earning', 'compounding'];
  const now = useNow(5000);
  const { data: feeds } = useApi<{ now: number; rows: FeedRow[] }>('/mainnet-feeds', 30_000);
  const s = session(now);
  const secsToReopen = Math.max(0, nextReopen(now) - now);
  return (
    <>
      <div className="hero">
        <div className="hero-copy">
          <div className="kicker">Base Stocks Maxxing · Agentic Stock Finance</div>
          <h1>Your agent's stocks keep <span className="word-slot"><AnimatePresence mode="wait" initial={false}><motion.span key={wordIndex} initial={reduced ? false : { opacity: 0, y: 22 }} animate={{ opacity: 1, y: 0 }} exit={reduced ? undefined : { opacity: 0, y: -22 }} transition={{ duration: 0.28, ease: 'easeOut' }}>{words[wordIndex]}.</motion.span></AnimatePresence></span><br />Its bills still get paid.</h1>
          <p className="lede">
            Agents that hold tokenized stocks shouldn't sell NVDA to pay a $0.02 API call. Stockline lets an agent draw USDC against its
            B20 stock, <b>just in time, for exactly what an x402 payment asks</b>, and repays from its own revenue. The risk engine knows
            when the market is closed: frozen Chainlink feeds shrink the credit line by a weekend gap buffer, and nobody gets liquidated against a stale price.
          </p>
          <div className="row" style={{ marginTop: 18 }}>
            <a className="btn" href="#/console">Watch the agent work</a>
            <a className="btn ghost" href="#/integrate">Add credit to your agent</a>
          </div>
          <div className="hero-micros"><span>X402 V2</span><span>COINBASE B20</span><span>CHAINLINK NAV</span><span>BASE SEPOLIA</span></div>
        </div>
        <div className="hero-right"><Pipeline /><MarketClock /></div>
      </div>

      <Reveal>
        <StatStrip />
      </Reveal>

      <Reveal>
        <h2>How a 402 gets paid without selling stock</h2>
        <div className="grid3" style={{ marginTop: 14 }}>
          <div><div className="step">01 · 402 PAYMENT REQUIRED</div><h3>The agent hits a paid API</h3><p className="note">The Stockline SDK reads the x402 price, checks network, asset and the agent's own spend policy, then compares it with the agent's USDC balance.</p></div>
          <div><div className="step">02 · drawFor402()</div><h3>It draws exactly the shortfall</h3><p className="note">The pool checks the owner's mandate (payee allowlist, per-draw and daily caps), the session-aware borrowing power and liquidity, then sends USDC. The draw is tied onchain to that API call.</p></div>
          <div><div className="step">03 · sweep()</div><h3>Revenue repays, tier rises</h3><p className="note">Buyers of the agent's own x402 service pay into its RevenueRouter. Sweeping repays the debt first; every clean cycle under 7 days raises the credit tier and the LTV.</p></div>
        </div>
      </Reveal>

      <Reveal>
        <h2>The collateral universe, live from Base mainnet</h2>
        <p className="note">
          All 13 Coinbase tokenized stocks that have a Chainlink total-return NAV feed. Feeds run 24/5, update on 0.5% deviation or a 24 h heartbeat, and hold
          their last value on weekends, holidays and during corporate actions. "LTV now" applies Stockline's gap buffer: z(2.33) × daily vol × √(days until the feeds resume).
        </p>
        <div className="home-table-scroll"><table style={{ marginTop: 12 }}>
          <thead>
            <tr><th>Stock</th><th className="r">NAV</th><th className="r">Last print</th><th className="r hide-m">Daily vol</th><th className="r">LTV now</th><th className="r hide-m">Gap buffer</th><th className="r">LTV at reopen</th></tr>
          </thead>
          <tbody>
            {(feeds?.rows ?? []).map((r) => {
              const age = (feeds?.now ?? now) - r.updatedAt;
              const fresh = age <= 26 * 3600;
              const l = ltvFor({ baseLtvBps: 5000, liqLtvBps: 7000, dailyVolBps: VOL[r.symbol] ?? 300, tierBonusBps: 0, fresh, paused: false, session: s, secondsToReopen: secsToReopen });
              return (
                <tr key={r.symbol}>
                  <td><b>{r.symbol}</b> <span className="muted hide-m">{r.name}</span> <a className="muted" href={baseAddr(r.feed)} target="_blank" rel="noreferrer">feed↗</a></td>
                  <td className="r num">${r.nav.toFixed(2)}</td>
                  <td className="r num">{fresh ? ago(age) : <span className="tag amber">frozen {ago(age)}</span>}</td>
                  <td className="r num hide-m">{pct(VOL[r.symbol] ?? 300)}</td>
                  <td className={`r num ${l.ltvNow < l.ltvOpen ? 'down' : ''}`}>{pct(l.ltvNow)}</td>
                  <td className="r num hide-m">{l.gap ? `−${pct(l.gap)}` : '—'}</td>
                  <td className="r num">{pct(l.ltvOpen)}</td>
                </tr>
              );
            })}
          </tbody>
        </table></div>
        {!feeds && <p className="muted">Reading 13 feeds from Base mainnet…</p>}
      </Reveal>

      <Reveal>
        <h2>Why this is the right default for agent credit</h2>
        <div className="cols" style={{ marginTop: 10 }}>
          <div>
            <h3>Never liquidate against a frozen feed</h3>
            <p className="note">Base's own B20 guidance for lending: enforce staleness bounds and never liquidate against a frozen feed. Stockline encodes it: liquidation is refused while the market is closed, while a feed is stale or paused for a corporate action, and until the first fresh NAV print after the reopen.</p>
          </div>
          <div>
            <h3>Corporate actions don't break the loan</h3>
            <p className="note">B20 stocks don't rebase: dividends and splits move only the ERC-8056 multiplier, and the NAV feed is total-return per raw token. Collateral is held in raw units, so a dividend applied on MSFTc this week changes nothing in the loan accounting.</p>
          </div>
        </div>
      </Reveal>
      <Reveal className="built-section"><div className="kicker">BUILT ON OPEN RAILS</div><Marquee /></Reveal>
      <Toasts />
    </>
  );
}
