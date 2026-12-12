#!/usr/bin/env -S npx tsx
/**
 * stockline-mcp: MCP stdio server that gives any agent a stock-backed credit line on Base.
 * Env: AGENT_PRIVATE_KEY (the agent key the owner authorised), optional BASE_SEPOLIA_RPC_URL.
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { config as loadEnv } from 'dotenv';
import { fileURLToPath } from 'node:url';
import { createPublicClient, createWalletClient, erc20Abi, http, parseUnits, type Hex, type PublicClient } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { baseSepolia } from 'viem/chains';
import {
  LIQ_STATUS,
  createCreditFetch,
  liqStatusText,
  loadDeployment,
  nextReopen,
  nextRegularOpen,
  poolAbi,
  readAccount,
  readMarket,
  session,
  sessionName,
  shortErr,
  usd,
} from '@stockline/sdk';

loadEnv({ path: fileURLToPath(new URL('../../../.env', import.meta.url)) });
const d = await loadDeployment('base-sepolia');
const account = privateKeyToAccount(process.env.AGENT_PRIVATE_KEY as Hex);
const transport = http(process.env.BASE_SEPOLIA_RPC_URL ?? 'https://sepolia.base.org');
const publicClient = createPublicClient({ chain: baseSepolia, transport }) as PublicClient;
const walletClient = createWalletClient({ account, chain: baseSepolia, transport });
const text = (v: unknown) => ({ content: [{ type: 'text' as const, text: typeof v === 'string' ? v : JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? x.toString() : x), 2) }] });

const server = new McpServer({ name: 'stockline', version: '0.1.0' });

server.registerTool(
  'stockline_status',
  { description: "This agent's Stockline credit line: debt, limit now vs. at reopen, tier, mandate, collateral, liquidation status." },
  async () => {
    const v = await readAccount(publicClient, d, account.address);
    return text({
      agent: account.address,
      active: v.active,
      debt: usd(v.debt, 4),
      limitNow: usd(v.borrowPower),
      limitAtReopen: usd(v.borrowPowerOpen),
      liquidationLine: usd(v.liqPower),
      tier: v.tier,
      cleanCycles: v.cleanCycles,
      session: sessionName(v.session),
      liquidation: liqStatusText[LIQ_STATUS[v.liquidation]],
      mandate: { perDraw: usd(v.mandate.perDrawCap), daily: usd(v.mandate.dailyCap), usedToday: usd(v.spentToday, 4), payees: v.mandate.allowAnyPayee ? 'any' : v.mandate.payees },
      collateral: v.collateral.map((c) => ({ token: c.token, shares: Number(c.raw) / 1e8, value: usd(c.valueUsdc), ltvNow: Number(c.ltvBpsNow) / 100, gapBuffer: Number(c.gapBufferBps) / 100, fresh: c.fresh, paused: c.paused })),
    });
  },
);

server.registerTool(
  'stockline_market_session',
  { description: 'US equity session as Stockline sees it (REGULAR / EXTENDED / CLOSED), when feeds resume, and the pool state.' },
  async () => {
    const now = Math.floor(Date.now() / 1000);
    const m = await readMarket(publicClient, d);
    return text({
      session: sessionName(session(now)),
      feedsResumeAt: new Date(nextReopen(now) * 1000).toISOString(),
      regularOpenAt: new Date(nextRegularOpen(now) * 1000).toISOString(),
      poolLiquidity: usd(m.cash),
      borrowAprPct: Number(m.borrowRateBps) / 100,
    });
  },
);

server.registerTool(
  'stockline_quote',
  { description: 'How much this agent can draw right now and after the market reopens.' },
  async () => {
    const v = await readAccount(publicClient, d, account.address);
    const room = (x: bigint) => (x > v.debt ? x - v.debt : 0n);
    return text({ canDrawNow: usd(room(v.borrowPower)), canDrawAtReopen: usd(room(v.borrowPowerOpen)), perDrawCap: usd(v.mandate.perDrawCap) });
  },
);

server.registerTool(
  'stockline_paid_fetch',
  {
    description: 'GET an x402-protected URL. If the agent lacks USDC, Stockline draws exactly the shortfall against its stock, then pays.',
    inputSchema: { url: z.string().url(), maxUsd: z.number().positive().max(10).default(1) },
  },
  async ({ url, maxUsd }) => {
    const steps: unknown[] = [];
    const credit = createCreditFetch({ account, walletClient, publicClient, deployment: d, policy: { maxPerRequest: parseUnits(String(maxUsd), 6) }, onStep: (s) => steps.push(s) });
    try {
      const res = await credit.fetch(url);
      const body = await res.text();
      return text({ status: res.status, steps, body: body.slice(0, 4000) });
    } catch (e) {
      return text({ error: shortErr(e), steps });
    }
  },
);

server.registerTool(
  'stockline_repay',
  { description: "Repay part or all of this agent's debt from its own USDC balance.", inputSchema: { amountUsd: z.number().positive() } },
  async ({ amountUsd }) => {
    const amount = parseUnits(String(amountUsd), 6);
    try {
      const a = await walletClient.writeContract({ address: d.usdc, abi: erc20Abi, functionName: 'approve', args: [d.pool, amount] });
      await publicClient.waitForTransactionReceipt({ hash: a });
      const h = await walletClient.writeContract({ address: d.pool, abi: poolAbi, functionName: 'repay', args: [account.address, amount] });
      await publicClient.waitForTransactionReceipt({ hash: h });
      return text({ ok: true, tx: `https://sepolia.basescan.org/tx/${h}` });
    } catch (e) {
      return text({ error: shortErr(e) });
    }
  },
);

await server.connect(new StdioServerTransport());
