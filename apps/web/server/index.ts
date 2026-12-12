/**
 * Stockline web API (Hono, :8787). Reads Base Sepolia through the Lens, indexes pool events incrementally,
 * reads the 13 real Base mainnet NAV feeds for the Market Clock, streams the agent console (SSE).
 */
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import { config as loadEnv } from 'dotenv';
import { fileURLToPath } from 'node:url';
import { readFile, stat, open } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { createPublicClient, http, parseAbi, parseAbiItem, type Address, type Log, type PublicClient } from 'viem';
import { base, baseSepolia } from 'viem/chains';
import { fetchCorporateActions, lensAbi, loadDeployment, poolAbi, readAgents, type Deployment } from '@stockline/sdk';

loadEnv({ path: fileURLToPath(new URL('../../../.env', import.meta.url)) });
const root = fileURLToPath(new URL('../../../', import.meta.url));
const consoleFile = `${root}.data/console.jsonl`;
const universe = JSON.parse(await readFile(`${root}docs/collateral-universe.json`, 'utf8')).assets as Array<{ symbol: string; name: string; token: Address; navFeed: Address }>;

const sepolia = createPublicClient({ chain: baseSepolia, transport: http(process.env.BASE_SEPOLIA_RPC_URL) }) as PublicClient;
const mainnet = createPublicClient({ chain: base, transport: http(process.env.BASE_RPC_URL) }) as PublicClient;
const feedAbi = parseAbi(['function latestRoundData() view returns (uint80,int256,uint256,uint256,uint80)']);
const json = (v: unknown) => JSON.parse(JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? x.toString() : x)));

let d: Deployment | null = null;
async function dep() {
  if (!d) d = await loadDeployment('base-sepolia');
  return d;
}

// ------------------------------------------------------------- tiny TTL cache
const cache = new Map<string, { at: number; v: unknown }>();
async function cached<T>(key: string, ttlMs: number, f: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.v as T;
  const v = await f();
  cache.set(key, { at: Date.now(), v });
  return v;
}

// ------------------------------------------------------------- event index
const EVENTS = [
  'event AccountOpened(address indexed agent, address indexed owner, address router)',
  'event Drawn(address indexed agent, address indexed payee, uint256 amount, bytes32 indexed ref, uint256 debtAfter)',
  'event Repaid(address indexed agent, address indexed payer, uint256 amount, uint256 debtAfter)',
  'event CycleClosed(address indexed agent, bool clean, uint256 duration, uint32 cleanCycles)',
  'event TierChanged(address indexed agent, uint8 oldTier, uint8 newTier)',
  'event CollateralDeposited(address indexed agent, uint256 indexed assetId, uint256 raw)',
  'event AuctionFill(address indexed agent, uint256 indexed assetId, address indexed buyer, uint256 raw, uint256 cost)',
  'event Deposit(address indexed sender, address indexed owner, uint256 assets, uint256 shares)',
  'event AgentRevoked(address indexed agent)',
] as const;
const eventAbis = EVENTS.map((e) => parseAbiItem(e));
type Indexed = { name: string; block: string; tx: string; ts?: number; args: Record<string, unknown> };
const indexed: Indexed[] = [];
let nextBlock = 0n;
// Public sepolia.base.org caps eth_getLogs at 200 blocks; raise LOG_CHUNK on a paid RPC.
const LOG_CHUNK = BigInt(process.env.LOG_CHUNK ?? 199);
const blockTs = new Map<bigint, number>();

async function indexTick() {
  const dd = await dep();
  if (nextBlock === 0n) nextBlock = BigInt(dd.deployBlock);
  const head = await sepolia.getBlockNumber();
  while (nextBlock <= head) {
    const to = nextBlock + LOG_CHUNK > head ? head : nextBlock + LOG_CHUNK;
    const logs = (await sepolia.getLogs({ address: dd.pool, events: eventAbis, fromBlock: nextBlock, toBlock: to })) as (Log & { eventName: string; args: Record<string, unknown> })[];
    for (const l of logs) {
      if (!blockTs.has(l.blockNumber!)) blockTs.set(l.blockNumber!, Number((await sepolia.getBlock({ blockNumber: l.blockNumber! })).timestamp));
      indexed.push(json({ name: l.eventName, block: l.blockNumber, tx: l.transactionHash, ts: blockTs.get(l.blockNumber!), args: l.args }));
    }
    nextBlock = to + 1n;
  }
}
setInterval(() => indexTick().catch((e) => console.error('index', e.message)), 15_000);
indexTick().catch((e) => console.error('index', e.message));

function stats() {
  const by = (n: string) => indexed.filter((e) => e.name === n);
  const drawn = by('Drawn');
  const sum = (xs: Indexed[], k: string) => xs.reduce((s, e) => s + Number(e.args[k] ?? 0), 0) / 1e6;
  const days: Record<string, { draws: number; usd: number }> = {};
  for (const e of drawn) {
    const day = new Date((e.ts ?? 0) * 1000).toISOString().slice(0, 10);
    days[day] ??= { draws: 0, usd: 0 };
    days[day].draws++;
    days[day].usd += Number(e.args.amount) / 1e6;
  }
  return {
    accounts: by('AccountOpened').length,
    draws: drawn.length,
    drawnUsd: sum(drawn, 'amount'),
    repaidUsd: sum(by('Repaid'), 'amount'),
    distinctPayees: new Set(drawn.map((e) => String(e.args.payee).toLowerCase())).size,
    cleanCycles: by('CycleClosed').filter((e) => e.args.clean).length,
    tierUps: by('TierChanged').length,
    lenders: new Set(by('Deposit').map((e) => String(e.args.owner).toLowerCase())).size,
    suppliedUsd: sum(by('Deposit'), 'assets'),
    liquidationFills: by('AuctionFill').length,
    byDay: days,
    indexedTo: nextBlock.toString(),
  };
}

// ------------------------------------------------------------- app
const app = new Hono();

app.get('/api/deployment', async (c) => c.json({ ...(await dep()), sellersUrl: process.env.PUBLIC_SELLERS_URL ?? null }));

app.get('/api/market', async (c) => {
  const dd = await dep();
  const m = await cached('market', 8_000, () => sepolia.readContract({ address: dd.lens, abi: lensAbi, functionName: 'marketView', args: [dd.pool] }));
  return c.json(json(m));
});

app.get('/api/mainnet-feeds', async (c) => {
  const rows = await cached('mainnet', 20_000, async () =>
    Promise.all(
      universe.map(async (u) => {
        const [, answer, , updatedAt] = await mainnet.readContract({ address: u.navFeed, abi: feedAbi, functionName: 'latestRoundData' });
        return { symbol: u.symbol, name: u.name, token: u.token, feed: u.navFeed, nav: Number(answer) / 1e8, updatedAt: Number(updatedAt) };
      }),
    ),
  );
  return c.json({ now: Math.floor(Date.now() / 1000), rows });
});

app.get('/api/account/:agent', async (c) => {
  const dd = await dep();
  const agent = c.req.param('agent') as Address;
  const v = await cached(`acct:${agent}`, 5_000, () => sepolia.readContract({ address: dd.lens, abi: lensAbi, functionName: 'accountView', args: [dd.pool, agent] }));
  const events = indexed.filter((e) => String(e.args.agent ?? '').toLowerCase() === agent.toLowerCase()).slice(-50).reverse();
  return c.json(json({ view: v, events }));
});

app.get('/api/agents', async (c) => {
  const dd = await dep();
  const list = await cached('agents', 10_000, async () => {
    const agents = await readAgents(sepolia, dd);
    return Promise.all(agents.map(async (a) => sepolia.readContract({ address: dd.lens, abi: lensAbi, functionName: 'accountView', args: [dd.pool, a] })));
  });
  return c.json(json(list));
});

app.get('/api/events', (c) => c.json(indexed.slice(-100).reverse()));
app.get('/api/stats', (c) => c.json(stats()));
app.get('/api/corporate-actions', async (c) => c.json(await cached('ca', 300_000, () => fetchCorporateActions())));

app.get('/api/console/recent', async (c) => {
  try {
    const lines = (await readFile(consoleFile, 'utf8')).trim().split('\n').slice(-150);
    return c.json(lines.map((l) => JSON.parse(l)));
  } catch {
    return c.json([]);
  }
});

app.get('/api/console/stream', (c) =>
  streamSSE(c, async (s) => {
    let pos = await stat(consoleFile).then((x) => x.size).catch(() => 0);
    for (let i = 0; i < 3600 && !c.req.raw.signal.aborted; i++) {
      const size = await stat(consoleFile).then((x) => x.size).catch(() => 0);
      if (size > pos) {
        const fh = await open(consoleFile, 'r');
        const buf = Buffer.alloc(size - pos);
        await fh.read(buf, 0, buf.length, pos);
        await fh.close();
        pos = size;
        for (const line of buf.toString('utf8').split('\n').filter(Boolean)) await s.writeSSE({ data: line });
      }
      await s.sleep(1000);
    }
  }),
);

let lastRun = 0;
app.post('/api/run', (c) => {
  if (Date.now() - lastRun < 60_000) return c.json({ ok: false, reason: 'rate limited: one run per minute' }, 429);
  lastRun = Date.now();
  const child = spawn('pnpm', ['--filter', '@stockline/agent', 'once'], { cwd: root, stdio: 'ignore', detached: true });
  child.unref();
  return c.json({ ok: true });
});

// Production: serve the built frontend from the same origin (pnpm --filter @stockline/web build first).
app.use('/*', serveStatic({ root: './dist' }));
app.get('*', serveStatic({ path: './dist/index.html' }));

serve({ fetch: app.fetch, port: Number(process.env.API_PORT ?? 8787) });
console.log('stockline api on :8787');
