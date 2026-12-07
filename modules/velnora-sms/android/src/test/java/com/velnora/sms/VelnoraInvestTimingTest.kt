package com.velnora.sms

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.TimeZone

/** When investment checks fire: local date + time to an instant, the due window, grace after a missed alarm, the next alarm. */
class VelnoraInvestTimingTest {
  private val india = TimeZone.getTimeZone("Asia/Kolkata")
  private val newYork = TimeZone.getTimeZone("America/New_York")
  private val money = InvestMoney("₹", ",", true)
  private fun prefs(advance: Boolean = false) = InvestPrefs(48, true, false, advance, money)
  private fun plan(id: String, time: String = "08:00") = InvestPlan(id, id, 2000, "daily", "sbi", "SBI", 0, "smart", "PhonePe", "SIP", time)
  private fun mirror(dates: List<String>, advance: Boolean = false, time: String = "08:00") =
    InvestMirror("u1", listOf(plan("p", time)), dates.map { InvestOccurrence("p", it) }, emptyMap(), prefs(advance))
  private fun at(date: String, time: String, zone: TimeZone = india) = VelnoraInvestTiming.instantOf(date, time, zone)!!

  @Test
  fun localDateAndTimeBecomeTheRightInstant() {
    assertEquals(java.time.Instant.parse("2026-12-07T02:30:00Z").toEpochMilli(), at("2026-12-07", "08:00"))
    assertEquals(java.time.Instant.parse("2026-12-07T13:00:00Z").toEpochMilli(), at("2026-12-07", "08:00", newYork))
    assertNull(VelnoraInvestTiming.instantOf("2026-02-30", "08:00", india))
    assertNull(VelnoraInvestTiming.instantOf("2026-12-07", "24:00", india))
    assertNull(VelnoraInvestTiming.instantOf("7 Dec", "08:00", india))
  }

  @Test
  fun daylightSavingKeepsTheDayAndMovesAMissingTimeForward() {
    // New York springs forward 02:00 -> 03:00 on 8 Mar 2026: 02:30 does not exist and becomes 03:30 that day.
    assertEquals(java.time.Instant.parse("2026-03-08T07:30:00Z").toEpochMilli(), at("2026-03-08", "02:30", newYork))
    // 08:00 to 08:00 across the change is 23 hours; across the November fall-back it is 25.
    assertEquals(23L * 3_600_000, at("2026-03-08", "08:00", newYork) - at("2026-03-07", "08:00", newYork))
    assertEquals(25L * 3_600_000, at("2026-11-01", "08:00", newYork) - at("2026-10-31", "08:00", newYork))
  }

  @Test
  fun previousDayCrossesMonthsYearsAndLeapDays() {
    assertEquals("2026-02-28", VelnoraInvestTiming.previousDay("2026-03-01"))
    assertEquals("2028-02-29", VelnoraInvestTiming.previousDay("2028-03-01"))
    assertEquals("2026-12-31", VelnoraInvestTiming.previousDay("2027-01-01"))
    assertNull(VelnoraInvestTiming.previousDay("bad"))
  }

  @Test
  fun dayBeforeRemindersOnlyWhenAskedFor() {
    assertEquals(listOf("check"), VelnoraInvestTiming.events(mirror(listOf("2026-12-08")), india).map { it.kind })
    val both = VelnoraInvestTiming.events(mirror(listOf("2026-12-08"), advance = true), india).sortedBy { it.atMs }
    assertEquals(listOf("advance", "check"), both.map { it.kind })
    assertEquals(at("2026-12-07", "08:00"), both[0].atMs)
    assertEquals("2026-12-08", both[0].date)
  }

  @Test
  fun dueWindowAllowsSlightlyEarlyAndLateButNotStale() {
    val m = mirror(listOf("2026-12-07"))
    val eight = at("2026-12-07", "08:00")
    assertEquals(0, VelnoraInvestTiming.due(m, emptySet(), eight - 61_000, india).size)
    assertEquals(1, VelnoraInvestTiming.due(m, emptySet(), eight - 59_000, india).size)
    assertEquals("five hours late (phone was off) still runs", 1, VelnoraInvestTiming.due(m, emptySet(), eight + 5L * 3_600_000, india).size)
    assertEquals("beyond the grace window it is dropped", 0, VelnoraInvestTiming.due(m, emptySet(), eight + 6L * 3_600_000 + 1, india).size)
    assertEquals("a checked event never runs twice", 0, VelnoraInvestTiming.due(m, setOf("p|2026-12-07|check"), eight, india).size)
  }

  @Test
  fun nextAlarmIsTheEarliestUncheckedEvent() {
    val m = mirror(listOf("2026-12-07", "2026-12-08"))
    val eight = at("2026-12-07", "08:00")
    assertEquals(eight, VelnoraInvestTiming.next(m, emptySet(), eight - 3_600_000, zone = india))
    assertEquals(at("2026-12-08", "08:00"), VelnoraInvestTiming.next(m, setOf("p|2026-12-07|check"), eight + 1000, zone = india))
    // After a reboot at 10:00 with the 08:00 check missed: run it shortly, not immediately and not tomorrow.
    val ten = eight + 2 * 3_600_000
    assertEquals(ten + VelnoraInvestTiming.MIN_DELAY_MS, VelnoraInvestTiming.next(m, emptySet(), ten, zone = india))
    // Just handled (even if recording failed): skip it, so a failure cannot loop.
    assertEquals(at("2026-12-08", "08:00"), VelnoraInvestTiming.next(m, emptySet(), eight, notBefore = eight + VelnoraInvestTiming.EARLY_MS, zone = india))
    assertNull(VelnoraInvestTiming.next(m, setOf("p|2026-12-07|check", "p|2026-12-08|check"), eight, zone = india))
    assertNull(VelnoraInvestTiming.next(mirror(emptyList()), emptySet(), eight, zone = india))
  }

  @Test
  fun aTimezoneChangeMovesTheInstantButNotTheDate() {
    val m = mirror(listOf("2026-12-07"), time = "09:30")
    val inIndia = VelnoraInvestTiming.events(m, india).single()
    val inNewYork = VelnoraInvestTiming.events(m, newYork).single()
    assertEquals(inIndia.date, inNewYork.date)
    assertTrue(inNewYork.atMs > inIndia.atMs)
    assertEquals(10L * 3_600_000 + 30 * 60_000, inNewYork.atMs - inIndia.atMs)
  }
}
