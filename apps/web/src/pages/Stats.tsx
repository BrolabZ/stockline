import { useApi, sepoliaTx, type IndexedEvent, type Stats } from '../lib';
import { describe } from './Account';

export function StatsPage() {
  const { data: st } = useApi<Stats>('/stats', 15_000);
  const { data: ev } = useApi<IndexedEvent[]>('/events', 15_000);
  const days = Object.entries(st?.byDay ?? {}).sort();
  const maxUsd = Math.max(0.0001, ...days.map(([, v]) => v.usd));
  return (
    <>
      <section>
        <div className="kicker">Every number here is read from Base Sepolia events</div>
        <h2>Traction</h2>
        <p className="note">These onchain counts include project-operated demo and QA wallets.</p>
        <div className="stats" style={{ marginTop: 14 }}>
          <div><div className="v">{st?.accounts ?? '–'}</div><div className="k">Credit accounts</div></div>
          <div><div className="v">{st?.draws ?? '–'}</div><div className="k">Credit draws</div></div>
          <div><div className="v">{st ? `$${st.drawnUsd.toFixed(2)}` : '–'}</div><div className="k">USDC drawn</div></div>
          <div><div className="v">{st ? `$${st.repaidUsd.toFixed(2)}` : '–'}</div><div className="k">USDC repaid</div></div>
          <div><div className="v">{st?.distinctPayees ?? '–'}</div><div className="k">Distinct payees</div></div>
          <div><div className="v">{st?.lenders ?? '–'}</div><div className="k">Lenders</div></div>
        </div>
      </section>
      <section>
        <h3>USDC drawn per day</h3>
        {days.map(([day, v]) => (
          <div key={day} className="row" style={{ margin: '6px 0' }}>
            <span className="num" style={{ width: 100 }}>{day}</span>
            <div className="bar" style={{ flex: 1 }}><i style={{ width: `${(v.usd / maxUsd) * 100}%` }} /></div>
            <span className="num" style={{ width: 150, textAlign: 'right' }}>${v.usd.toFixed(2)} · {v.draws} draws</span>
          </div>
        ))}
        {days.length === 0 && <p className="muted">No draws yet.</p>}
      </section>
      <section>
        <h3>Latest pool events</h3>
        <table>
          <thead><tr><th>When</th><th>Event</th><th>Detail</th><th className="r">Tx</th></tr></thead>
          <tbody>
            {(ev ?? []).slice(0, 40).map((e) => (
              <tr key={e.tx + e.name + String(e.args.agent ?? '')}>
                <td className="num">{e.ts ? new Date(e.ts * 1000).toISOString().slice(5, 19).replace('T', ' ') : ''}</td>
                <td><b>{e.name}</b></td>
                <td className="num">{describe(e)}</td>
                <td className="r"><a href={sepoliaTx(e.tx)} target="_blank" rel="noreferrer">{e.tx.slice(0, 10)}↗</a></td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  );
}
