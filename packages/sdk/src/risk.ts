/**
 * TypeScript mirror of MarketClock.sol + the pool's session-aware LTV math.
 * Used by the UI to show "LTV now vs. at reopen" and by the MCP quote tool. Must match Solidity exactly
 * (see test/risk.test.ts, vectors taken from contracts/test/*.t.sol).
 */
export enum Session {
  REGULAR = 0,
  EXTENDED = 1,
  CLOSED = 2,
}
export const sessionName = (s: number) => (['REGULAR', 'EXTENDED', 'CLOSED'] as const)[s] ?? 'UNKNOWN';

const DAY = 86_400;
const HOUR = 3_600;
const OPEN_SOD = 9 * HOUR + 30 * 60;
const CLOSE_SOD = 16 * HOUR;
const RESUME_SOD = 20 * HOUR;

export function daysFromCivil(y: number, m: number, d: number): number {
  return Math.floor(Date.UTC(y, m - 1, d) / 1000 / DAY);
}
export const weekday = (dayIndex: number) => (dayIndex + 4) % 7;
const firstSundayOnOrAfter = (d: number) => d + ((7 - weekday(d)) % 7);

export function isDST(ts: number): boolean {
  const y = new Date(ts * 1000).getUTCFullYear();
  const start = (firstSundayOnOrAfter(daysFromCivil(y, 3, 1)) + 7) * DAY + 7 * HOUR;
  const end = firstSundayOnOrAfter(daysFromCivil(y, 11, 1)) * DAY + 6 * HOUR;
  return ts >= start && ts < end;
}
export const nyOffset = (ts: number) => (isDST(ts) ? 4 : 5) * HOUR;
export const nyDay = (ts: number) => Math.floor((ts - nyOffset(ts)) / DAY);
export function nyToUtc(localDay: number, sod: number): number {
  const local = localDay * DAY + sod;
  const guess = local + 5 * HOUR;
  return isDST(guess) ? local + 4 * HOUR : guess;
}

export const DEFAULT_HOLIDAYS = new Set([daysFromCivil(2026, 12, 25), daysFromCivil(2027, 1, 1)]);

export function session(ts: number, holidays = DEFAULT_HOLIDAYS): Session {
  const local = ts - nyOffset(ts);
  const ld = Math.floor(local / DAY);
  const sod = local % DAY;
  const wd = weekday(ld);
  if (wd === 6) return Session.CLOSED;
  if (wd === 0 && sod < RESUME_SOD) return Session.CLOSED;
  if (wd === 5 && sod >= RESUME_SOD) return Session.CLOSED;
  if (holidays.has(ld) && sod < RESUME_SOD) return Session.CLOSED;
  if (wd >= 1 && wd <= 5 && sod >= OPEN_SOD && sod < CLOSE_SOD && !holidays.has(ld)) return Session.REGULAR;
  return Session.EXTENDED;
}

export function nextReopen(ts: number, holidays = DEFAULT_HOLIDAYS): number {
  if (session(ts, holidays) !== Session.CLOSED) return ts;
  const ld = nyDay(ts);
  for (let d = 0; d <= 14; d++) {
    const t = nyToUtc(ld + d, RESUME_SOD);
    if (t > ts && session(t, holidays) !== Session.CLOSED) return t;
  }
  return ts + 3 * DAY;
}

/** Next regular-hours open (09:30 ET on a trading day), for display. */
export function nextRegularOpen(ts: number, holidays = DEFAULT_HOLIDAYS): number {
  const ld = nyDay(ts);
  for (let d = 0; d <= 14; d++) {
    const t = nyToUtc(ld + d, OPEN_SOD);
    if (t > ts && session(t, holidays) === Session.REGULAR) return t;
  }
  return ts;
}

/** Integer sqrt (floor), like OpenZeppelin Math.sqrt. */
export function isqrt(n: bigint): bigint {
  if (n < 0n) throw new Error('negative');
  if (n < 2n) return n;
  let x = n;
  let y = (x + 1n) / 2n;
  while (y < x) {
    x = y;
    y = (x + n / x) / 2n;
  }
  return x;
}

export const Z_X100 = 233n;
export const FROZEN_UNKNOWN_SECS = 72 * HOUR;

export function gapBufferBps(dailyVolBps: number, secondsFrozen: number): number {
  const sqrtDays1e9 = isqrt((BigInt(secondsFrozen) * 10n ** 18n) / BigInt(DAY));
  return Number((Z_X100 * BigInt(dailyVolBps) * sqrtDays1e9) / (100n * 10n ** 9n));
}

export type LtvInput = {
  baseLtvBps: number;
  liqLtvBps: number;
  dailyVolBps: number;
  tierBonusBps: number;
  fresh: boolean;
  paused: boolean;
  session: Session;
  secondsToReopen: number; // nextReopen - now (0 if open)
  extendedPenaltyBps?: number;
};

export function ltvFor(i: LtvInput): { ltvNow: number; gap: number; ltvOpen: number } {
  let ltvOpen = i.baseLtvBps + i.tierBonusBps;
  const ceiling = i.liqLtvBps - 500;
  if (ltvOpen > ceiling) ltvOpen = ceiling;
  let ltvNow = ltvOpen;
  let gap = 0;
  if (i.session === Session.EXTENDED) ltvNow -= Math.min(ltvNow, i.extendedPenaltyBps ?? 300);
  if (i.session === Session.CLOSED || !i.fresh) {
    let secs = i.session === Session.CLOSED ? i.secondsToReopen : 0;
    if (!i.fresh && i.session !== Session.CLOSED) secs = FROZEN_UNKNOWN_SECS;
    if (i.paused && secs < FROZEN_UNKNOWN_SECS) secs = FROZEN_UNKNOWN_SECS;
    gap = gapBufferBps(i.dailyVolBps, secs);
    ltvNow -= Math.min(ltvNow, gap);
  }
  return { ltvNow, gap, ltvOpen };
}

export const LIQ_STATUS = ['HEALTHY', 'LIQUIDATABLE', 'BLOCKED_MARKET_CLOSED', 'BLOCKED_FROZEN_FEED', 'BLOCKED_AWAITING_FIRST_PRINT'] as const;
export const liqStatusText: Record<(typeof LIQ_STATUS)[number], string> = {
  HEALTHY: 'Healthy',
  LIQUIDATABLE: 'Liquidatable',
  BLOCKED_MARKET_CLOSED: 'Underwater, but the market is closed: no liquidation against a frozen feed',
  BLOCKED_FROZEN_FEED: 'Underwater, but the NAV feed is frozen or paused: no liquidation',
  BLOCKED_AWAITING_FIRST_PRINT: 'Underwater: waiting for the first fresh NAV print after reopen',
};
