// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @title MarketClock
/// @notice US equity session calendar computed from block.timestamp, with US daylight-saving rules.
/// Sessions follow the Coinbase/Chainlink 24/5 NAV feeds: they can move from Sunday 20:00 ET to Friday 20:00 ET,
/// and hold their last value from Friday 20:00 ET to Sunday 20:00 ET (CLOSED) and on market holidays.
library MarketClock {
    enum Session {
        REGULAR, // Mon-Fri 09:30-16:00 America/New_York
        EXTENDED, // weekday pre-market / after-hours / overnight: 24/5 feeds may still update
        CLOSED // weekend or holiday: feeds frozen, gap risk accumulates
    }

    uint256 internal constant DAY = 86_400;
    uint256 internal constant HOUR = 3_600;
    uint256 internal constant OPEN_SOD = 9 * HOUR + 30 * 60; // 09:30
    uint256 internal constant CLOSE_SOD = 16 * HOUR; // 16:00
    uint256 internal constant RESUME_SOD = 20 * HOUR; // 20:00, the 24/5 overnight session

    /// Days since 1970-01-01 for a civil date (Howard Hinnant's algorithm).
    function daysFromCivil(uint256 y, uint256 m, uint256 d) internal pure returns (uint256) {
        if (m <= 2) y -= 1;
        uint256 era = y / 400;
        uint256 yoe = y - era * 400;
        uint256 mp = m > 2 ? m - 3 : m + 9;
        uint256 doy = (153 * mp + 2) / 5 + d - 1;
        uint256 doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
        return era * 146_097 + doe - 719_468;
    }

    /// Civil year for a day index (days since epoch).
    function yearFromDays(uint256 z) internal pure returns (uint256 y) {
        z += 719_468;
        uint256 era = z / 146_097;
        uint256 doe = z - era * 146_097;
        uint256 yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
        uint256 doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
        uint256 mp = (5 * doy + 2) / 153;
        uint256 m = mp < 10 ? mp + 3 : mp - 9;
        y = yoe + era * 400;
        if (m <= 2) y += 1;
    }

    /// 0 = Sunday ... 6 = Saturday (1970-01-01 was a Thursday).
    function weekday(uint256 dayIndex) internal pure returns (uint256) {
        return (dayIndex + 4) % 7;
    }

    function _firstSundayOnOrAfter(uint256 dayIndex) private pure returns (uint256) {
        return dayIndex + (7 - weekday(dayIndex)) % 7;
    }

    /// US DST: from the 2nd Sunday of March 07:00 UTC (02:00 EST) to the 1st Sunday of November 06:00 UTC (02:00 EDT).
    function isDST(uint256 ts) internal pure returns (bool) {
        uint256 y = yearFromDays(ts / DAY);
        uint256 start = (_firstSundayOnOrAfter(daysFromCivil(y, 3, 1)) + 7) * DAY + 7 * HOUR;
        uint256 end = _firstSundayOnOrAfter(daysFromCivil(y, 11, 1)) * DAY + 6 * HOUR;
        return ts >= start && ts < end;
    }

    /// Seconds to subtract from UTC to get New York local time.
    function nyOffset(uint256 ts) internal pure returns (uint256) {
        return isDST(ts) ? 4 * HOUR : 5 * HOUR;
    }

    /// New York local day index for a UTC timestamp (used as the holiday key).
    function nyDay(uint256 ts) internal pure returns (uint256) {
        return (ts - nyOffset(ts)) / DAY;
    }

    /// UTC timestamp of a New York local wall-clock time.
    function nyToUtc(uint256 localDay, uint256 sod) internal pure returns (uint256) {
        uint256 local = localDay * DAY + sod;
        // Try EST first, then correct if that instant falls in DST.
        uint256 guess = local + 5 * HOUR;
        return isDST(guess) ? local + 4 * HOUR : guess;
    }

    function session(uint256 ts, mapping(uint256 => bool) storage holidays) internal view returns (Session) {
        uint256 local = ts - nyOffset(ts);
        uint256 ld = local / DAY;
        uint256 sod = local % DAY;
        uint256 wd = weekday(ld);
        if (wd == 6) return Session.CLOSED;
        if (wd == 0 && sod < RESUME_SOD) return Session.CLOSED;
        if (wd == 5 && sod >= RESUME_SOD) return Session.CLOSED;
        if (holidays[ld] && sod < RESUME_SOD) return Session.CLOSED;
        if (wd >= 1 && wd <= 5 && sod >= OPEN_SOD && sod < CLOSE_SOD && !holidays[ld]) return Session.REGULAR;
        return Session.EXTENDED;
    }

    /// When the current CLOSED period ends (feeds resume). Returns ts if not closed.
    function nextReopen(uint256 ts, mapping(uint256 => bool) storage holidays) internal view returns (uint256) {
        if (session(ts, holidays) != Session.CLOSED) return ts;
        uint256 ld = nyDay(ts);
        for (uint256 d = 0; d <= 14; d++) {
            uint256 t = nyToUtc(ld + d, RESUME_SOD);
            if (t > ts && session(t, holidays) != Session.CLOSED) return t;
        }
        return ts + 3 * DAY; // unreachable with a sane holiday list; conservative fallback
    }

    /// The most recent instant (<= ts) at which a CLOSED period ended. Liquidations need a NAV print after this.
    function lastReopen(uint256 ts, mapping(uint256 => bool) storage holidays) internal view returns (uint256) {
        uint256 ld = nyDay(ts);
        for (uint256 d = 0; d <= 14 && d <= ld; d++) {
            uint256 t = nyToUtc(ld - d, RESUME_SOD);
            if (t <= ts && session(t, holidays) != Session.CLOSED && session(t - 1, holidays) == Session.CLOSED) {
                return t;
            }
        }
        return 0;
    }
}
