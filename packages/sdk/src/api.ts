/** Coinbase Tokenized Stocks API (read-only, no key). */
export const TS_API = 'https://api.coinbase.com/v1/tokenized-stocks';

export type CorporateAction = {
  id: string;
  contract_address: string;
  symbol: string;
  description: string;
  status: string;
  announced_at?: string;
  applied_at?: string;
};

export async function fetchCorporateActions(ticker?: string): Promise<CorporateAction[]> {
  const q = ticker ? `?ticker=${encodeURIComponent(ticker)}` : '';
  const res = await fetch(`${TS_API}/corporate-actions${q}`);
  if (!res.ok) throw new Error(`corporate-actions HTTP ${res.status}`);
  return ((await res.json()).corporate_actions ?? []) as CorporateAction[];
}

export async function fetchTokenMetadata(ticker: string) {
  const res = await fetch(`${TS_API}/metadata/${encodeURIComponent(ticker)}`);
  if (!res.ok) throw new Error(`metadata HTTP ${res.status}`);
  return (await res.json()) as { contract_address: string; name: string; symbol: string; description: string };
}

export type TokenRecord = {
  contract_address: string;
  symbol: string;
  name: string;
  multiplier: number;
  nav_price?: number;
  nav_price_updated_at?: string;
  total_supply?: number;
};

export async function fetchTokens(): Promise<TokenRecord[]> {
  const res = await fetch(`${TS_API}?page_size=500&include_zero_supply=false`);
  if (!res.ok) throw new Error(`tokens HTTP ${res.status}`);
  return ((await res.json()).tokens ?? []) as TokenRecord[];
}
