/**
 * x402 demo sellers on Base Sepolia:
 *   GET /filingdesk/:ticker      $0.02  corporate actions + metadata + multiplier from the Coinbase Tokenized Stocks API
 *   GET /gapwatch/:ticker        $0.01  live Base MAINNET NAV feed age, session, gap buffer, countdown to reopen
 *   GET /analyst/report/:ticker  $0.05  the Analyst agent's report; payTo = the agent's Stockline RevenueRouter
 * Free: GET /catalog, GET /health
 */
import 'dotenv/config';
import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { paymentMiddleware } from '@x402/hono';
import { HTTPFacilitatorClient, x402ResourceServer } from '@x402/core/server';
import { ExactEvmScheme } from '@x402/evm/exact/server';
import { createPublicClient, http, parseAbi, type Address } from 'viem';
import { base } from 'viem/chains';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { config as loadEnv } from 'dotenv';
import {
  fetchCorporateActions,
  fetchTokens,
  gapBufferBps,
  loadDeployment,
  nextReopen,
  nextRegularOpen,
  poolAbi,
  session,
  sessionName,
} from '@stockline/sdk';

loadEnv({ path: fileURLToPath(new URL('../../../.env', import.meta.url)) });

const PORT = Number(process.env.SELLERS_PORT ?? 4021);
const d = await loadDeployment('base-sepolia');
const network = `eip155:${d.chainId}` as const;
const vendor = (process.env.VENDOR_ADDRESS ?? process.env.DEPLOYER_ADDRESS) as Address;
const agent = process.env.AGENT_ADDRESS as Address;
const dataDir = fileURLToPath(new URL('../../../.data/', import.meta.url));

const sepolia = createPublicClient({ chain: (await import('viem/chains')).baseSepolia, transport: http(process.env.BASE_SEPOLIA_RPC_URL) });
const mainnet = createPublicClient({ chain: base, transport: http(process.env.BASE_RPC_URL) });
const analystRouter = (await sepolia.readContract({ address: d.pool, abi: poolAbi, functionName: 'routerOf', args: [agent] })) as Address;
const feedAbi = parseAbi(['function latestRoundData() view returns (uint80,int256,uint256,uint256,uint80)']);

const facilitator = new HTTPFacilitatorClient({ url: process.env.X402_FACILITATOR_URL ?? 'https://x402.org/facilitator' });
const server = new x402ResourceServer(facilitator).register(network, new ExactEvmScheme());

const catalog = {
  'GET /filingdesk/*': { price: '$0.02', payTo: vendor, description: 'FilingDesk: corporate actions, metadata and ERC-8056 multiplier for a Coinbase tokenized stock' },
  'GET /gapwatch/*': { price: '$0.01', payTo: vendor, description: 'GapWatch: live Base mainnet NAV feed age, market session, weekend gap buffer and reopen countdown' },
  'GET /analyst/report/*': { price: '$0.05', payTo: analystRouter, description: "Analyst agent's research note (revenue repays its Stockline credit line)" },
};

const app = new Hono();
app.use('*', cors({ origin: '*', exposeHeaders: ['PAYMENT-REQUIRED', 'PAYMENT-RESPONSE'] }));
app.get('/health', (c) => c.json({ ok: true, network, vendor, analystRouter }));
app.get('/catalog', (c) => c.json({ network, asset: d.usdc, endpoints: catalog }));

app.use(
  paymentMiddleware(
    Object.fromEntries(
      Object.entries(catalog).map(([route, v]) => [
        route,
        { accepts: [{ scheme: 'exact', price: v.price, network, payTo: v.payTo }], description: v.description, mimeType: 'application/json' },
      ]),
    ),
    server,
  ),
);

const symbolOf = (t: string) => (t.toUpperCase().endsWith('C') ? t.slice(0, -1).toUpperCase() + 'c' : t.toUpperCase() + 'c');

app.get('/filingdesk/:ticker', async (c) => {
  const sym = symbolOf(c.req.param('ticker'));
  const [actions, tokens] = await Promise.all([fetchCorporateActions(), fetchTokens()]);
  const token = tokens.find((t) => t.symbol === sym);
  if (!token) return c.json({ error: `unknown ticker ${sym}` }, 404);
  const mine = actions.filter((a) => a.symbol === sym).slice(0, 5);
  return c.json({
    symbol: sym,
    name: token.name,
    contract: token.contract_address,
    multiplier: token.multiplier,
    navPrice: token.nav_price ?? null,
    navUpdatedAt: token.nav_price_updated_at ?? null,
    corporateActions: mine,
    note: mine.length ? `${mine.length} corporate action(s) on record; multiplier ${token.multiplier}` : 'no corporate actions on record',
    source: 'https://api.coinbase.com/v1/tokenized-stocks',
    servedAt: new Date().toISOString(),
  });
});

app.get('/gapwatch/:ticker', async (c) => {
  const sym = symbolOf(c.req.param('ticker'));
  const asset = d.assets[sym];
  if (!asset) return c.json({ error: `GapWatch covers ${Object.keys(d.assets).join(', ')}` }, 404);
  const [, answer, , updatedAt] = await mainnet.readContract({ address: asset.mainnetFeed, abi: feedAbi, functionName: 'latestRoundData' });
  const now = Math.floor(Date.now() / 1000);
  const s = session(now);
  const reopen = nextReopen(now);
  const secs = Math.max(0, reopen - now);
  return c.json({
    symbol: sym,
    mainnetFeed: asset.mainnetFeed,
    navUsd: Number(answer) / 1e8,
    feedAgeSeconds: now - Number(updatedAt),
    session: sessionName(s),
    feedsResumeAt: new Date(reopen * 1000).toISOString(),
    regularOpenAt: new Date(nextRegularOpen(now) * 1000).toISOString(),
    gapBufferBps: s === 2 ? gapBufferBps(asset.dailyVolBps, secs) : 0,
    dailyVolBps: asset.dailyVolBps,
    servedAt: new Date().toISOString(),
  });
});

app.get('/analyst/report/:ticker', async (c) => {
  const sym = symbolOf(c.req.param('ticker'));
  try {
    const report = JSON.parse(await readFile(`${dataDir}reports/${sym}.json`, 'utf8'));
    return c.json(report);
  } catch {
    return c.json({ error: `no report for ${sym} yet` }, 404);
  }
});

serve({ fetch: app.fetch, port: PORT });
console.log(`sellers on http://localhost:${PORT} (${network}); vendor ${vendor}; analyst router ${analystRouter}`);
