import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { createConfig, http } from 'wagmi';
import { baseSepolia } from 'wagmi/chains';
import { coinbaseWallet, injected } from 'wagmi/connectors';
import type { Deployment } from '@stockline/sdk';

export const wagmiConfig = createConfig({
  chains: [baseSepolia],
  connectors: [injected(), coinbaseWallet({ appName: 'Stockline' })],
  transports: { [baseSepolia.id]: http() },
});

export async function api<T>(path: string): Promise<T> {
  const r = await fetch(`/api${path}`);
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
  return r.json() as Promise<T>;
}

export function useApi<T>(path: string | null, refetchMs = 10_000) {
  return useQuery({ queryKey: [path], queryFn: () => api<T>(path!), enabled: !!path, refetchInterval: refetchMs });
}

export const useDeployment = () => useApi<Deployment>('/deployment', 0);

export function useNow(ms = 1000) {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    const t = setInterval(() => setNow(Math.floor(Date.now() / 1000)), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

export function useRoute(): [string, string[]] {
  const [hash, setHash] = useState(() => window.location.hash || '#/');
  useEffect(() => {
    const f = () => setHash(window.location.hash || '#/');
    window.addEventListener('hashchange', f);
    return () => window.removeEventListener('hashchange', f);
  }, []);
  const parts = hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  return [parts[0] ?? '', parts.slice(1)];
}

export const n = (v: string | number | bigint | undefined) => Number(v ?? 0);
export const usd = (atomic: string | number | bigint | undefined, dp = 2) =>
  `$${(n(atomic) / 1e6).toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp })}`;
export const pct = (bps: string | number | undefined, dp = 1) => `${(n(bps) / 100).toFixed(dp)}%`;
export const px8 = (v: string | number | undefined) => `$${(n(v) / 1e8).toFixed(2)}`;
export const short = (a?: string) => (a ? `${a.slice(0, 6)}…${a.slice(-4)}` : '');
export const sepoliaTx = (h: string) => `https://sepolia.basescan.org/tx/${h}`;
export const sepoliaAddr = (a: string) => `https://sepolia.basescan.org/address/${a}`;
export const baseAddr = (a: string) => `https://basescan.org/address/${a}`;

export function ago(secs: number) {
  if (secs < 0) secs = 0;
  if (secs < 90) return `${secs}s`;
  if (secs < 5400) return `${Math.round(secs / 60)}m`;
  if (secs < 172800) return `${(secs / 3600).toFixed(1)}h`;
  return `${(secs / 86400).toFixed(1)}d`;
}

export function countdown(secs: number) {
  if (secs <= 0) return '00:00:00';
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = secs % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export type CollateralView = {
  assetId: string; token: string; feed: string; raw: string; price: string; updatedAt: string; paused: boolean; fresh: boolean;
  valueUsdc: string; ltvBpsNow: string; gapBufferBps: string; ltvBpsOpen: string; liqLtvBps: string; dailyVolBps: string; uiMultiplier: string;
};
export type Mandate = { perDrawCap: string; dailyCap: string; expiry: string; allowAnyPayee: boolean; payees: string[] };
export type AccountView = {
  agent: string; owner: string; router: string; active: boolean; airbag: boolean; debt: string; borrowPower: string; borrowPowerOpen: string;
  liqPower: string; tier: number; cleanCycles: number; lateCycles: number; drawCount: number; spentToday: string; totalDrawn: string;
  totalRepaid: string; cycleStart: string; routerBalance: string; session: number; nextReopen: string; liquidation: number; mandate: Mandate;
  collateral: CollateralView[];
};
export type MarketView = {
  session: number; nextReopen: string; lastReopen: string; timestamp: string; cash: string; debt: string; supplyRateBps: string;
  borrowRateBps: string; utilizationBps: string; agents: string; assets: CollateralView[];
};
export type Stats = {
  accounts: number; draws: number; drawnUsd: number; repaidUsd: number; distinctPayees: number; cleanCycles: number; tierUps: number;
  lenders: number; suppliedUsd: number; liquidationFills: number; byDay: Record<string, { draws: number; usd: number }>; indexedTo: string;
};
export type IndexedEvent = { name: string; block: string; tx: string; ts?: number; args: Record<string, string | boolean> };
