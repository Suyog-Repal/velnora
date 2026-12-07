package com.velnora.sms

import java.util.Calendar
import java.util.TimeZone

/**
 * When investment checks happen. Pure (only java.util): dates come from JS's tested schedule functions; this file only
 * turns "date + local time" into an instant on the phone's current clock and timezone, at the moment it is asked, so a
 * timezone change or daylight-saving shift moves the instant but never the date.
 *
 * - check:   on the date, at the reminder time;
 * - advance: (optional) the day before, at the same time, for the same date.
 * An event can still run up to GRACE_MS late (the phone was off, Doze delayed an inexact alarm); older ones are dropped.
 */
object VelnoraInvestTiming {
  const val GRACE_MS = 6L * 3_600_000
  /** An alarm that wakes slightly early still counts as on time. */
  const val EARLY_MS = 60_000L
  /** Something already due is run shortly after scheduling, never in the same instant. */
  const val MIN_DELAY_MS = 5_000L
  private val DATE = Regex("(\\d{4})-(\\d{2})-(\\d{2})")
  private val TIME = Regex("([01]\\d|2[0-3]):([0-5]\\d)")

  data class Event(val planId: String, val date: String, val kind: String, val atMs: Long) {
    val key get() = VelnoraInvestStore.key(planId, date, kind)
  }

  /** The instant of a local date and time; null if either is malformed. A time skipped by daylight saving moves forward. */
  fun instantOf(date: String, time: String, zone: TimeZone = TimeZone.getDefault()): Long? {
    val d = DATE.matchEntire(date) ?: return null
    val t = TIME.matchEntire(time) ?: return null
    val (y, m, day) = d.destructured
    val c = Calendar.getInstance(zone)
    c.clear()
    c.isLenient = true
    c.set(y.toInt(), m.toInt() - 1, day.toInt(), t.groupValues[1].toInt(), t.groupValues[2].toInt(), 0)
    // Reject 2026-02-30 style dates instead of rolling them into March.
    if (c.get(Calendar.YEAR) != y.toInt() || c.get(Calendar.MONTH) != m.toInt() - 1 || c.get(Calendar.DAY_OF_MONTH) != day.toInt()) return null
    return c.timeInMillis
  }

  fun previousDay(date: String): String? {
    val d = DATE.matchEntire(date) ?: return null
    val (y, m, day) = d.destructured
    val c = Calendar.getInstance(TimeZone.getTimeZone("UTC"))
    c.clear()
    c.set(y.toInt(), m.toInt() - 1, day.toInt())
    c.add(Calendar.DAY_OF_MONTH, -1)
    return "%04d-%02d-%02d".format(c.get(Calendar.YEAR), c.get(Calendar.MONTH) + 1, c.get(Calendar.DAY_OF_MONTH))
  }

  fun events(m: InvestMirror, zone: TimeZone = TimeZone.getDefault()): List<Event> {
    val times = m.plans.associate { it.id to it.reminderTime }
    val out = ArrayList<Event>()
    for (o in m.occurrences) {
      val time = times[o.planId] ?: continue
      instantOf(o.date, time, zone)?.let { out.add(Event(o.planId, o.date, "check", it)) }
      if (m.prefs.advanceReminder) {
        previousDay(o.date)?.let { prev -> instantOf(prev, time, zone)?.let { out.add(Event(o.planId, o.date, "advance", it)) } }
      }
    }
    return out
  }

  /** Everything to evaluate now: not yet checked, within [now - GRACE, now + EARLY]. */
  fun due(m: InvestMirror, checked: Set<String>, now: Long, zone: TimeZone = TimeZone.getDefault()): List<Event> =
    events(m, zone).filter { it.atMs <= now + EARLY_MS && it.atMs >= now - GRACE_MS && it.key !in checked }.sortedBy { it.atMs }

  /**
   * When to wake next, or null when nothing is left. Something missed but still within grace (after a reboot) runs
   * shortly; events at or before `notBefore` are ignored (they were just handled, even if recording them failed).
   */
  fun next(m: InvestMirror, checked: Set<String>, now: Long, notBefore: Long = Long.MIN_VALUE, zone: TimeZone = TimeZone.getDefault()): Long? {
    val first = events(m, zone).asSequence()
      .filter { it.atMs >= now - GRACE_MS && it.atMs > notBefore && it.key !in checked }
      .minOfOrNull { it.atMs } ?: return null
    return maxOf(first, now + MIN_DELAY_MS)
  }
}
