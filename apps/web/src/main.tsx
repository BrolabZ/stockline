import React from 'react';
import ReactDOM from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { WagmiProvider, useAccount, useConnect, useDisconnect } from 'wagmi';
import { wagmiConfig, useRoute, short } from './lib';
import { Home } from './pages/Home';
import { AccountPage, AccountsPage } from './pages/Account';
import { Lend } from './pages/Lend';
import { ConsolePage } from './pages/Console';
import { Integrate } from './pages/Integrate';
import { StatsPage } from './pages/Stats';
import './styles.css';

const qc = new QueryClient();

function Wallet() {
  const { address, isConnected } = useAccount();
  const { connect, connectors } = useConnect();
  const { disconnect } = useDisconnect();
  if (isConnected) return <button className="btn ghost small" onClick={() => disconnect()}>{short(address)} · disconnect</button>;
  return (
    <div className="row">
      {connectors.slice(0, 2).map((c) => (
        <button key={c.uid} className="btn small" onClick={() => connect({ connector: c })}>{c.name === 'Injected' ? 'Connect wallet' : c.name}</button>
      ))}
    </div>
  );
}

const NAV: [string, string][] = [
  ['', 'Market'],
  ['accounts', 'Agent accounts'],
  ['console', 'Live console'],
  ['lend', 'Lend'],
  ['stats', 'Traction'],
  ['integrate', 'Integrate'],
];

function App() {
  const [page, args] = useRoute();
  const body =
    page === 'account' && args[0] ? <AccountPage agent={args[0]} /> :
    page === 'accounts' ? <AccountsPage /> :
    page === 'lend' ? <Lend /> :
    page === 'console' ? <ConsolePage /> :
    page === 'integrate' ? <Integrate /> :
    page === 'stats' ? <StatsPage /> : <Home />;
  return (
    <>
      <div className="banner">Base Sepolia testnet · mock B20 stocks priced by the live Base mainnet Coinbase NAV feeds · not available to US persons</div>
      <header className="mast">
        <div className="wrap">
          <div className="mast-top">
            <a className="brand" href="#/">Stockline<small>stock-backed credit for agents</small></a>
            <Wallet />
          </div>
          <nav className="nav">
            {NAV.map(([k, label]) => (
              <a key={k} href={`#/${k}`} className={page === k || (k === 'accounts' && page === 'account') ? 'on' : ''}>{label}</a>
            ))}
          </nav>
        </div>
      </header>
      <main className="wrap">{body}</main>
      <footer className="wrap">
        Stockline is unaudited hackathon software built for Base Stocks Maxxing (Agentic Stock Finance). It does not offer stock trading and is not available to US persons.
        Testnet only: mock tokenized stocks mirror the live Coinbase NAV feeds on Base mainnet. Not financial advice.
      </footer>
    </>
  );
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <WagmiProvider config={wagmiConfig}>
      <QueryClientProvider client={qc}>
        <App />
      </QueryClientProvider>
    </WagmiProvider>
  </React.StrictMode>,
);
