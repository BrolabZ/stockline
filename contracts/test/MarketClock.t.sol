// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {MarketClock} from "../src/MarketClock.sol";

contract ClockHarness {
    mapping(uint256 => bool) public holidays;

    function setHoliday(uint256 d) external {
        holidays[d] = true;
    }

    function session(uint256 ts) external view returns (uint8) {
        return uint8(MarketClock.session(ts, holidays));
    }

    function nextReopen(uint256 ts) external view returns (uint256) {
        return MarketClock.nextReopen(ts, holidays);
    }

    function lastReopen(uint256 ts) external view returns (uint256) {
        return MarketClock.lastReopen(ts, holidays);
    }
}

contract MarketClockTest is Test {
    ClockHarness h;
    uint8 constant REGULAR = 0;
    uint8 constant EXTENDED = 1;
    uint8 constant CLOSED = 2;

    function setUp() public {
        h = new ClockHarness();
        h.setHoliday(MarketClock.daysFromCivil(2026, 12, 25));
    }

    function utc(uint256 y, uint256 m, uint256 d, uint256 hh, uint256 mm) internal pure returns (uint256) {
        return MarketClock.daysFromCivil(y, m, d) * 1 days + hh * 1 hours + mm * 1 minutes;
    }

    function test_epochAndWeekday() public pure {
        assertEq(MarketClock.daysFromCivil(1970, 1, 1), 0);
        assertEq(MarketClock.weekday(MarketClock.daysFromCivil(2026, 12, 11)), 5); // Friday
        assertEq(MarketClock.yearFromDays(MarketClock.daysFromCivil(2026, 12, 31)), 2026);
        assertEq(MarketClock.yearFromDays(MarketClock.daysFromCivil(2027, 1, 1)), 2027);
    }

    function test_winterSessions() public view {
        assertEq(h.session(utc(2026, 12, 11, 17, 8)), REGULAR); // Fri 12:08 EST
        assertEq(h.session(utc(2026, 12, 11, 14, 29)), EXTENDED); // Fri 09:29 EST
        assertEq(h.session(utc(2026, 12, 11, 14, 30)), REGULAR); // Fri 09:30 EST
        assertEq(h.session(utc(2026, 12, 11, 21, 0)), EXTENDED); // Fri 16:00 EST
        assertEq(h.session(utc(2026, 12, 12, 0, 59)), EXTENDED); // Fri 19:59 EST
        assertEq(h.session(utc(2026, 12, 12, 1, 0)), CLOSED); // Fri 20:00 EST
        assertEq(h.session(utc(2026, 12, 12, 23, 59)), CLOSED); // Sat (contest deadline)
        assertEq(h.session(utc(2026, 12, 14, 0, 59)), CLOSED); // Sun 19:59 EST
        assertEq(h.session(utc(2026, 12, 14, 1, 0)), EXTENDED); // Sun 20:00 EST
        assertEq(h.session(utc(2026, 12, 14, 14, 30)), REGULAR); // Mon 09:30 EST
    }

    function test_summerSessionsDST() public view {
        assertEq(h.session(utc(2026, 7, 10, 13, 30)), REGULAR); // Fri 09:30 EDT
        assertEq(h.session(utc(2026, 7, 10, 13, 29)), EXTENDED);
        assertEq(h.session(utc(2026, 7, 10, 20, 0)), EXTENDED); // 16:00 EDT
        assertEq(h.session(utc(2026, 7, 11, 0, 0)), CLOSED); // Fri 20:00 EDT
        // DST boundaries 2026: starts Sun Mar 8 07:00 UTC, ends Sun Nov 1 06:00 UTC
        assertTrue(!MarketClock.isDST(utc(2026, 3, 8, 6, 59)));
        assertTrue(MarketClock.isDST(utc(2026, 3, 8, 7, 0)));
        assertTrue(MarketClock.isDST(utc(2026, 11, 1, 5, 59)));
        assertTrue(!MarketClock.isDST(utc(2026, 11, 1, 6, 0)));
        assertEq(h.session(utc(2026, 3, 9, 13, 30)), REGULAR); // Mon after DST start, 09:30 EDT
        assertEq(h.session(utc(2026, 11, 2, 14, 30)), REGULAR); // Mon after DST end, 09:30 EST
    }

    function test_holiday() public view {
        assertEq(h.session(utc(2026, 12, 25, 15, 0)), CLOSED); // Christmas Fri 10:00 EST
        assertEq(h.session(utc(2026, 12, 24, 15, 0)), REGULAR); // Thu
        // Christmas is a Friday: closed straight through to Sun Dec 27 20:00 EST
        assertEq(h.nextReopen(utc(2026, 12, 25, 15, 0)), utc(2026, 12, 28, 1, 0));
    }

    function test_nextAndLastReopen() public view {
        uint256 sat = utc(2026, 12, 12, 12, 0);
        assertEq(h.nextReopen(sat), utc(2026, 12, 14, 1, 0));
        uint256 open = utc(2026, 12, 11, 17, 0);
        assertEq(h.nextReopen(open), open);
        assertEq(h.lastReopen(utc(2026, 12, 14, 15, 0)), utc(2026, 12, 14, 1, 0));
        assertEq(h.lastReopen(utc(2026, 12, 11, 17, 0)), utc(2026, 12, 7, 1, 0));
    }
}
