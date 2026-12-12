import { useState } from 'react';
import { parseUnits } from 'viem';
import { useAccount, useReadContract } from 'wagmi';
import { poolAbi } from '@stockline/sdk';
import { pct, useApi, useDeployment, usd, type MarketView } from '../lib';
import { approve, TxStatus, useTx } from '../tx';

export function Lend() {
  const { data: d } = useDeployment();
  const { data: m } = useApi<MarketView>('/market', 10_000);
  const { address } = useAccount();
  const { run, status } = useTx();
  const [amt, setAmt] = useState('5');
  const { data: shares } = useReadContract({ address: d?.pool, abi: poolAbi, functionName: 'balanceOf', args: address ? [address] : undefined, query: { enabled: !!address && !!d, refetchInterval: 10_000 } });
  const { data: maxW } = useReadContract({ address: d?.pool, abi: poolAbi, functionName: 'maxWithdraw', args: address ? [address] : undefined, query: { enabled: !!address && !!d, refetchInterval: 10_000 } });
  if (!d || !m) return <section><p className="muted">Loading pool…</p></section>;
  return (
    <>
      <section>
        <div className="kicker">ERC-4626 vault · slUSDC</div>
        <h2>Lend USDC to agents, secured by tokenized stock</h2>
        <p className="note">Lenders earn the borrow rate on a kinked curve (2% base, +8% to 80% utilisation, steep above). Every loan is over-collateralised by B20 stock, and the collateral is never sold against a frozen feed.</p>
        <div className="stats" style={{ marginTop: 14 }}>
          <div><div className="v">{usd(m.cash)}</div><div className="k">Available</div></div>
          <div><div className="v">{usd(m.debt, 4)}</div><div className="k">Lent to agents</div></div>
          <div><div className="v">{pct(m.utilizationBps)}</div><div className="k">Utilisation</div></div>
          <div><div className="v">{pct(m.borrowRateBps, 2)}</div><div className="k">Borrow APR</div></div>
          <div><div className="v">{pct(m.supplyRateBps, 2)}</div><div className="k">Supply APR</div></div>
          <div><div className="v">{m.agents}</div><div className="k">Agent accounts</div></div>
        </div>
      </section>
      <section className="cols">
        <div className="card">
          <h3>Supply</h3>
          <p className="note">Base Sepolia USDC from <a href="https://faucet.circle.com/" target="_blank" rel="noreferrer">faucet.circle.com</a>.</p>
          <div className="row">
            <input value={amt} onChange={(e) => setAmt(e.target.value)} style={{ width: 120 }} />
            <button className="btn" disabled={status.busy || !address} onClick={() => {
              const a = parseUnits(amt || '0', 6);
              run(`Supply ${amt} USDC`, [approve(d.usdc, d.pool, a), { address: d.pool, abi: poolAbi, functionName: 'deposit', args: [a, address!] }]);
            }}>Supply</button>
          </div>
        </div>
        <div className="card">
          <h3>Your position</h3>
          <p className="num">{address ? `${shares !== undefined ? (Number(shares) / 1e12).toFixed(4) : '…'} slUSDC · withdrawable ${maxW !== undefined ? usd(maxW as bigint, 4) : '…'}` : 'Connect a wallet.'}</p>
          <button className="btn ghost" disabled={status.busy || !address || !maxW} onClick={() => run('Withdraw all', [{ address: d.pool, abi: poolAbi, functionName: 'withdraw', args: [maxW as bigint, address!, address!] }])}>Withdraw available</button>
        </div>
      </section>
      <section><TxStatus s={status} /></section>
    </>
  );
}
