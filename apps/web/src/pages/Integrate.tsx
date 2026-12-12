import { useDeployment } from '../lib';

export function Integrate() {
  const { data: d } = useDeployment();
  const sellersUrl = (d as { sellersUrl?: string | null } | undefined)?.sellersUrl;
  const sdk = `import { createCreditFetch, loadDeployment } from '@stockline/sdk';
import { createPublicClient, createWalletClient, http } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { baseSepolia } from 'viem/chains';

const account = privateKeyToAccount(process.env.AGENT_PRIVATE_KEY);
const credit = createCreditFetch({
  account,
  walletClient: createWalletClient({ account, chain: baseSepolia, transport: http() }),
  publicClient: createPublicClient({ chain: baseSepolia, transport: http() }),
  deployment: await loadDeployment('base-sepolia'),
  policy: { maxPerRequest: 2_000_000n, maxPerSession: 10_000_000n },
});

// Any x402 endpoint. On a 402 the SDK draws exactly the shortfall against your stock, then pays.
const res = await credit.fetch('https://api.example.com/paid-endpoint');`;
  const mcp = `{
  "mcpServers": {
    "stockline": {
      "command": "pnpm",
      "args": ["--dir", "/path/to/stockline", "--filter", "stockline-mcp", "start"],
      "env": { "AGENT_PRIVATE_KEY": "0x…" }
    }
  }
}`;
  return (
    <>
      <section>
        <h2>Add a stock-backed credit line to your agent</h2>
        <p className="note">Three steps: open an account for your agent's key (Agent accounts page), post B20 stock, wrap your agent's fetch. Nothing else in your agent changes: it still pays x402 the normal way, with USDC that Stockline lends it at the moment of the 402.</p>
      </section>
      <section className="cols">
        <div>
          <h3>TypeScript SDK</h3>
          <pre className="code">{sdk}</pre>
        </div>
        <div>
          <h3>MCP server (Claude, Codex, any MCP client)</h3>
          <pre className="code">{mcp}</pre>
          <p className="note">Tools: <span className="mono">stockline_status</span>, <span className="mono">stockline_quote</span>, <span className="mono">stockline_paid_fetch</span>, <span className="mono">stockline_repay</span>, <span className="mono">stockline_market_session</span>.</p>
        </div>
      </section>
      {sellersUrl && (
        <section>
          <h2>Live x402 sellers you can pay right now</h2>
          <p className="note">Base Sepolia USDC, settled through the public x402 facilitator. Point your agent's credit fetch at any of them. To draw for FilingDesk or GapWatch, add their payee to your mandate: <span className="mono">0xb0124de7A3B32DF711D4a377d0723f4A5E91cE97</span>.</p>
          <table>
            <tbody>
              {[
                ['FilingDesk', '/filingdesk/NVDAc', '$0.02', 'filing summary from the Coinbase Tokenized Stocks API'],
                ['GapWatch', '/gapwatch/TSLAc', '$0.01', 'gap risk read from the live Base mainnet NAV feeds'],
                ['Analyst report', '/analyst/report/NVDAc', '$0.05', "the Analyst agent's note; pays its RevenueRouter"],
              ].map(([n, path, price, what]) => (
                <tr key={n}><td>{n}</td><td className="num mono">GET {sellersUrl}{path}</td><td className="num">{price}</td><td>{what}</td></tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
      <section>
        <h2>The risk math, exactly as the contract runs it</h2>
        <pre className="code">{`ltv_open = baseLtv (50%) + tierBonus (0 / 2.5 / 5 / 7.5 / 10%)          capped at liqLtv − 5%
EXTENDED session (weekday overnight, 24/5 feeds):   ltv_now = ltv_open − 3%
CLOSED session (Fri 20:00 → Sun 20:00 ET, holidays)
  or feed stale / paused for a corporate action:   ltv_now = ltv_open − gap
      gap = 2.33 × dailyVol × √(hours until feeds resume / 24)          (72 h if paused)
borrowPower = Σ value × ltv_now          liquidation line = Σ value × liqLtv (70%)

liquidate() only if   debt > liquidation line
                 AND  session ≠ CLOSED
                 AND  every collateral feed is fresh and not paused
                 AND  its last print is newer than the reopen and than any observed pause`}</pre>
        <p className="note">Example: TSLAc (4% daily vol) on a Saturday noon UTC, 37 h before the feeds resume: gap = 2.33 × 4% × √(37/24) = 11.6%, so the line drops from 50% to 38.4% LTV, and comes back automatically at the first fresh print.</p>
      </section>
      <section>
        <h2>Contracts on Base Sepolia</h2>
        {d && (
          <table>
            <tbody>
              {(['pool', 'lens', 'registry', 'routerImplementation', 'usdc'] as const).map((k) => (
                <tr key={k}><td>{k}</td><td className="num"><a href={`https://sepolia.basescan.org/address/${d[k]}`} target="_blank" rel="noreferrer">{d[k]}</a></td></tr>
              ))}
              {Object.values(d.assets).map((a) => (
                <tr key={a.symbol}><td>{a.symbol} (mock) · feed mirrors</td><td className="num"><a href={`https://sepolia.basescan.org/address/${a.token}`} target="_blank" rel="noreferrer">{a.token}</a> ← <a href={`https://basescan.org/address/${a.mainnetFeed}`} target="_blank" rel="noreferrer">mainnet feed</a></td></tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </>
  );
}
