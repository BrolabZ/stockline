import { describe, expect, it } from 'vitest';
import { Session, daysFromCivil, gapBufferBps, isDST, ltvFor, nextReopen, session } from '../src/risk';

const utc = (y: number, m: number, d: number, hh: number, mm: number) => daysFromCivil(y, m, d) * 86400 + hh * 3600 + mm * 60;

// Vectors mirror contracts/test/MarketClock.t.sol and StocklinePool.t.sol
describe('MarketClock mirror', () => {
  it('winter sessions', () => {
    expect(session(utc(2026, 12, 11, 17, 8))).toBe(Session.REGULAR);
    expect(session(utc(2026, 12, 11, 14, 29))).toBe(Session.EXTENDED);
    expect(session(utc(2026, 12, 11, 21, 0))).toBe(Session.EXTENDED);
    expect(session(utc(2026, 12, 12, 1, 0))).toBe(Session.CLOSED);
    expect(session(utc(2026, 12, 14, 1, 0))).toBe(Session.EXTENDED);
  });
  it('DST + holidays + reopen', () => {
    expect(isDST(utc(2026, 3, 8, 6, 59))).toBe(false);
    expect(isDST(utc(2026, 3, 8, 7, 0))).toBe(true);
    expect(session(utc(2026, 7, 10, 13, 30))).toBe(Session.REGULAR);
    expect(session(utc(2026, 12, 25, 15, 0))).toBe(Session.CLOSED);
    expect(nextReopen(utc(2026, 12, 12, 12, 0))).toBe(utc(2026, 12, 14, 1, 0));
    expect(nextReopen(utc(2026, 12, 25, 15, 0))).toBe(utc(2026, 12, 28, 1, 0));
  });
});

describe('risk math mirror', () => {
  it('gap buffer vectors', () => {
    expect(gapBufferBps(400, 2 * 86400)).toBe(1318);
    expect(gapBufferBps(200, 37 * 3600)).toBe(578);
    expect(gapBufferBps(200, 0)).toBe(0);
  });
  it('ltv per session', () => {
    const base = { baseLtvBps: 5000, liqLtvBps: 7000, dailyVolBps: 200, tierBonusBps: 0, fresh: true, paused: false, secondsToReopen: 0 };
    expect(ltvFor({ ...base, session: Session.REGULAR }).ltvNow).toBe(5000);
    expect(ltvFor({ ...base, session: Session.EXTENDED }).ltvNow).toBe(4700);
    expect(ltvFor({ ...base, session: Session.CLOSED, secondsToReopen: 37 * 3600 }).ltvNow).toBe(5000 - 578);
    expect(ltvFor({ ...base, session: Session.REGULAR, paused: true, fresh: false }).gap).toBe(gapBufferBps(200, 72 * 3600));
    expect(ltvFor({ ...base, session: Session.REGULAR, tierBonusBps: 2000 }).ltvOpen).toBe(6500);
  });
});
