import { useState } from 'react';
import { isAddress, parseUnits, type Address } from 'viem';
import { LIQ_STATUS, liqStatusText, mockB20Abi, poolAbi, routerAbi, sessionName } from '@stockline/sdk';
import { ago, countdown, n, pct, px8, sepoliaAddr, sepoliaTx, short, useApi, useDeployment, useNow, usd, type AccountView, type IndexedEvent } from '../lib';
import { approve, TxStatus, useTx } from '../tx';

const TIERS = [0, 1, 3, 7, 15];
const TIER_BONUS = [0, 250, 500, 750, 1000];

function symbolOf(d: ReturnType<typeof useDeployment>['data'], token: string) {
  return Object.values(d?.assets ?? {}).find((a) => a.token.toLowerCase() === token.toLowerCase())?.symbol ?? short(token);
}

function Health({ v }: { v: AccountView }) {
  const max = Math.max(n(v.liqPower), n(v.debt), 1) * 1.1;
  const w = (x: number) => `${Math.min(100, (x / max) * 100)}%`;
  return (
    <div>
      <div className="bar">
        <i style={{ width: w(n(v.debt)) }} />
        <em style={{ left: w(n(v.borrowPower)) }} title="borrowing power now" />
        <b style={{ left: w(n(v.liqPower)) }} title="liquidation line" />
      </div>
      <div className="legend">
        <span>■ debt {usd(v.debt, 4)}</span>
        <span style={{ color: 'var(--blue)' }}>| limit now {usd(v.borrowPower)}</span>
        <span>limit at reopen {usd(v.borrowPowerOpen)}</span>
        <span style={{ color: 'var(--red)' }}>| liquidation line {usd(v.liqPower)}</span>
      </div>
    </div>
  );
}

export function AccountPage({ agent }: { agent: string }) {
  const { data: d } = useDeployment();
  const { data, refetch } = useApi<{ view: AccountView; events: IndexedEvent[] }>(`/account/${agent}`, 8_000);
  const now = useNow();
  const { run, status, address } = useTx();
  const [asset, setAsset] = useState('GOOGLc');
  const [amt, setAmt] = useState('1');
  const [perDraw, setPerDraw] = useState('2');
  const [daily, setDaily] = useState('10');
  const [payee, setPayee] = useState('');
  if (!data || !d) return <section><p className="muted">Loading account…</p></section>;
  const v = data.view;
  if (v.owner === '0x0000000000000000000000000000000000000000') return <section><h2>No credit account for {short(agent)}</h2><p><a href="#/accounts">Open one</a></p></section>;
  const isOwner = address?.toLowerCase() === v.owner.toLowerCase();
  const liq = LIQ_STATUS[v.liquidation];
  const reopenIn = n(v.nextReopen) - now;
  const after = () => setTimeout(() => refetch(), 1500);

  return (
    <>
      <section>
        <div className="kicker">Agent credit account</div>
        <h2 className="mono" style={{ fontSize: 22 }}>{agent}</h2>
        <div className="row note">
          <span>owner <a href={sepoliaAddr(v.owner)} target="_blank" rel="noreferrer">{short(v.owner)}</a></span>
          <span>revenue router <a href={sepoliaAddr(v.router)} target="_blank" rel="noreferrer">{short(v.router)}</a> ({usd(v.routerBalance, 4)} waiting)</span>
          <span className={`tag ${v.active ? 'green' : 'red'}`}>{v.active ? 'ACTIVE' : 'REVOKED'}</span>
          <span className={`tag ${v.session === 2 ? 'amber' : 'blue'}`}>{sessionName(v.session)}{v.session === 2 ? ` · reopen in ${countdown(reopenIn)}` : ''}</span>
          {v.airbag && <span className="tag blue">AIRBAG ON</span>}
        </div>
      </section>

      <section>
        <div className="stats">
          <div><div className="v">{usd(v.debt, 4)}</div><div className="k">Debt</div></div>
          <div><div className="v">{usd(v.borrowPower)}</div><div className="k">Limit now</div></div>
          <div><div className="v">{usd(v.borrowPowerOpen)}</div><div className="k">Limit at reopen</div></div>
          <div><div className="v">T{v.tier}</div><div className="k">Credit tier (+{pct(TIER_BONUS[v.tier], 1)} LTV)</div></div>
          <div><div className="v">{v.drawCount}</div><div className="k">Draws</div></div>
          <div><div className="v">{v.cleanCycles}/{v.lateCycles}</div><div className="k">Clean / late cycles</div></div>
        </div>
        <div style={{ marginTop: 18 }}><Health v={v} /></div>
        <p className={liq === 'HEALTHY' ? 'note' : 'err'} style={{ marginTop: 8 }}>Liquidation status: {liqStatusText[liq]}</p>
      </section>

      <section>
        <h3>Collateral</h3>
        <table>
          <thead><tr><th>Stock</th><th className="r">Shares</th><th className="r">NAV</th><th className="r">Value</th><th className="r">Feed</th><th className="r">LTV now</th><th className="r hide-m">Gap buffer</th><th className="r">LTV at reopen</th></tr></thead>
          <tbody>
            {v.collateral.map((c) => (
              <tr key={c.assetId}>
                <td><b>{symbolOf(d, c.token)}</b> {c.paused && <span className="tag red">CORPORATE ACTION</span>}</td>
                <td className="r num">{(n(c.raw) / 1e8).toFixed(4)}</td>
                <td className="r num">{px8(c.price)}</td>
                <td className="r num">{usd(c.valueUsdc)}</td>
                <td className="r num">{c.fresh ? ago(now - n(c.updatedAt)) : <span className="tag amber">frozen {ago(now - n(c.updatedAt))}</span>}</td>
                <td className={`r num ${n(c.ltvBpsNow) < n(c.ltvBpsOpen) ? 'down' : ''}`}>{pct(c.ltvBpsNow)}</td>
                <td className="r num hide-m">{n(c.gapBufferBps) ? `−${pct(c.gapBufferBps)}` : '—'}</td>
                <td className="r num">{pct(c.ltvBpsOpen)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="cols">
        <div>
          <h3>Mandate (enforced onchain on every draw)</h3>
          <table>
            <tbody>
              <tr><td>Per draw cap</td><td className="r num">{usd(v.mandate.perDrawCap)}</td></tr>
              <tr><td>Daily cap</td><td className="r num">{usd(v.mandate.dailyCap)} <span className="muted">({usd(v.spentToday, 4)} used today)</span></td></tr>
              <tr><td>Expiry</td><td className="r num">{n(v.mandate.expiry) ? new Date(n(v.mandate.expiry) * 1000).toISOString() : 'none'}</td></tr>
              <tr><td>Payees</td><td className="r num">{v.mandate.allowAnyPayee ? 'any' : v.mandate.payees.map((p) => short(p)).join(', ')}</td></tr>
            </tbody>
          </table>
          <h3 style={{ marginTop: 18 }}>Credit ladder</h3>
          <div className="row">
            {TIERS.map((t, i) => (
              <span key={i} className={`tag ${i <= v.tier ? 'blue' : ''}`}>T{i}: {t}+ clean · +{pct(TIER_BONUS[i], 1)}</span>
            ))}
          </div>
        </div>
        <div className="card">
          <h3>Owner controls</h3>
          {!isOwner && <p className="muted">Connect the owner wallet ({short(v.owner)}) to manage this account.</p>}
          <label>Post collateral</label>
          <div className="row">
            <select value={asset} onChange={(e) => setAsset(e.target.value)} style={{ width: 120 }}>
              {Object.keys(d.assets).map((s) => <option key={s}>{s}</option>)}
            </select>
            <input value={amt} onChange={(e) => setAmt(e.target.value)} style={{ width: 90 }} />
            <button className="btn small" disabled={!isOwner || status.busy} onClick={() => {
              const a = d.assets[asset];
              const raw = parseUnits(amt || '0', 8);
              run(`Deposit ${amt} ${asset}`, [approve(a.token, d.pool, raw), { address: d.pool, abi: poolAbi, functionName: 'depositCollateral', args: [agent, BigInt(a.assetId), raw] }]).then(after);
            }}>Deposit</button>
          </div>
          <label>Mandate: per draw / daily (USDC), extra payee (optional)</label>
          <div className="row">
            <input value={perDraw} onChange={(e) => setPerDraw(e.target.value)} style={{ width: 70 }} />
            <input value={daily} onChange={(e) => setDaily(e.target.value)} style={{ width: 70 }} />
            <input value={payee} onChange={(e) => setPayee(e.target.value)} placeholder="0x… payee" style={{ flex: 1, minWidth: 140 }} />
            <button className="btn small" disabled={!isOwner || status.busy} onClick={() => {
              const payees = [...v.mandate.payees, ...(isAddress(payee) ? [payee] : [])].slice(0, 8) as Address[];
              run('Set mandate', [{ address: d.pool, abi: poolAbi, functionName: 'setMandate', args: [agent, { perDrawCap: parseUnits(perDraw, 6), dailyCap: parseUnits(daily, 6), expiry: 0n, allowAnyPayee: false, payees }] }]).then(after);
            }}>Save</button>
          </div>
          <div className="row" style={{ marginTop: 14 }}>
            {v.active ? (
              <button className="btn small danger" disabled={!isOwner || status.busy} onClick={() => run('Revoke agent', [{ address: d.pool, abi: poolAbi, functionName: 'revokeAgent', args: [agent] }]).then(after)}>Kill switch: revoke agent</button>
            ) : (
              <button className="btn small" disabled={!isOwner || status.busy} onClick={() => run('Reactivate', [{ address: d.pool, abi: poolAbi, functionName: 'reactivateAgent', args: [agent] }]).then(after)}>Reactivate</button>
            )}
            <button className="btn small ghost" disabled={!isOwner || status.busy} onClick={() => run('Airbag', [{ address: d.pool, abi: poolAbi, functionName: 'setAirbag', args: [agent, !v.airbag] }]).then(after)}>{v.airbag ? 'Disable' : 'Enable'} airbag</button>
            <button className="btn small ghost" disabled={status.busy || n(v.routerBalance) === 0} onClick={() => run('Sweep revenue', [{ address: v.router as Address, abi: routerAbi, functionName: 'sweep' }]).then(after)}>Sweep router</button>
          </div>
          <div style={{ marginTop: 10 }}><TxStatus s={status} /></div>
        </div>
      </section>

      <section>
        <h3>Onchain history</h3>
        <table>
          <thead><tr><th>When</th><th>Event</th><th>Detail</th><th className="r">Tx</th></tr></thead>
          <tbody>
            {data.events.map((e) => (
              <tr key={e.tx + e.name}>
                <td className="num">{e.ts ? new Date(e.ts * 1000).toISOString().slice(5, 19).replace('T', ' ') : ''}</td>
                <td><b>{e.name}</b></td>
                <td className="num">{describe(e)}</td>
                <td className="r"><a href={sepoliaTx(e.tx)} target="_blank" rel="noreferrer">{e.tx.slice(0, 10)}↗</a></td>
              </tr>
            ))}
          </tbody>
        </table>
        {data.events.length === 0 && <p className="muted">No events indexed yet.</p>}
      </section>
    </>
  );
}

export function describe(e: IndexedEvent) {
  const a = e.args;
  switch (e.name) {
    case 'Drawn': return `${usd(a.amount as string, 4)} for payee ${short(a.payee as string)} · debt ${usd(a.debtAfter as string, 4)}`;
    case 'Repaid': return `${usd(a.amount as string, 4)} by ${short(a.payer as string)} · debt ${usd(a.debtAfter as string, 4)}`;
    case 'CycleClosed': return `${a.clean ? 'clean' : 'late'} cycle in ${ago(n(a.duration as string))} · ${a.cleanCycles} clean`;
    case 'TierChanged': return `tier ${a.oldTier} → ${a.newTier}`;
    case 'CollateralDeposited': return `${(n(a.raw as string) / 1e8).toFixed(4)} shares (asset ${a.assetId})`;
    case 'AccountOpened': return `owner ${short(a.owner as string)}`;
    case 'AuctionFill': return `${(n(a.raw as string) / 1e8).toFixed(4)} shares for ${usd(a.cost as string)}`;
    case 'Deposit': return `${usd(a.assets as string)} supplied`;
    default: return '';
  }
}

export function AccountsPage() {
  const { data: d } = useDeployment();
  const { data: list, refetch } = useApi<AccountView[]>('/agents', 15_000);
  const { run, status, address } = useTx();
  const [agent, setAgent] = useState('');
  if (!d) return <section><p className="muted">Loading…</p></section>;
  return (
    <>
      <section>
        <h2>Agent credit accounts</h2>
        <p className="note">Each account belongs to a human owner and authorises one agent key to draw. Anyone can open one on Base Sepolia: take free mock stock from the faucet, open an account for your agent's address, post collateral, then point your agent at the SDK.</p>
        <table style={{ marginTop: 10 }}>
          <thead><tr><th>Agent</th><th>Owner</th><th className="r">Collateral</th><th className="r">Debt</th><th className="r">Limit now</th><th className="r">Tier</th><th className="r">Draws</th><th></th></tr></thead>
          <tbody>
            {(list ?? []).map((v) => (
              <tr key={v.agent}>
                <td className="num"><a href={`#/account/${v.agent}`}>{short(v.agent)}</a></td>
                <td className="num">{short(v.owner)}</td>
                <td className="r num">{usd(v.collateral.reduce((s, c) => s + n(c.valueUsdc), 0))}</td>
                <td className="r num">{usd(v.debt, 4)}</td>
                <td className="r num">{usd(v.borrowPower)}</td>
                <td className="r num">T{v.tier}</td>
                <td className="r num">{v.drawCount}</td>
                <td className="r">{v.active ? '' : <span className="tag red">revoked</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <section className="cols">
        <div className="card">
          <h3>1 · Get free mock stock</h3>
          <p className="note">Mock B20 stocks (8 decimals, ERC-8056 multiplier) priced by the live Base mainnet NAV feeds. 2 shares per address per day.</p>
          <div className="row">
            {Object.values(d.assets).map((a) => (
              <button key={a.symbol} className="btn small ghost" disabled={status.busy} onClick={() => run(`Faucet ${a.symbol}`, [{ address: a.token, abi: mockB20Abi, functionName: 'faucet' }])}>{a.symbol}</button>
            ))}
          </div>
        </div>
        <div className="card">
          <h3>2 · Open a credit account</h3>
          <p className="note">You become the owner. Default mandate: $2 per draw, $10 per day, any payee (tighten it later).</p>
          <label>Agent address</label>
          <div className="row">
            <input value={agent} onChange={(e) => setAgent(e.target.value)} placeholder="0x… your agent's EOA" style={{ flex: 1 }} />
            <button className="btn small" disabled={!isAddress(agent) || status.busy || !address} onClick={() =>
              run('Open account', [{ address: d.pool, abi: poolAbi, functionName: 'openAccount', args: [agent, { perDrawCap: 2_000_000n, dailyCap: 10_000_000n, expiry: 0n, allowAnyPayee: true, payees: [] }] }]).then(() => { refetch(); window.location.hash = `#/account/${agent}`; })
            }>Open</button>
          </div>
        </div>
      </section>
      <section><TxStatus s={status} /></section>
    </>
  );
}
