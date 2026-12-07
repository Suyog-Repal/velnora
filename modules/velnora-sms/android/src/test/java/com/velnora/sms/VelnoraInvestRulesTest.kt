package com.velnora.sms

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * Runs the shared balance-check cases (src/investments/__tests__/checkVectors.json) against the native rules, so the
 * alarm engine and the TypeScript rules cannot drift apart.
 */
class VelnoraInvestRulesTest {
  private fun vectors(): JSONObject {
    var dir: File? = File(System.getProperty("user.dir")).absoluteFile
    while (dir != null) {
      val f = File(dir, "src/investments/__tests__/checkVectors.json")
      if (f.isFile) return JSONObject(f.readText(Charsets.UTF_8))
      dir = dir.parentFile
    }
    throw AssertionError("checkVectors.json not found above ${System.getProperty("user.dir")}")
  }

  private fun JSONArray.objects() = (0 until length()).map { getJSONObject(it) }

  @Test
  fun sharedCasesMatchTheTypeScriptRules() {
    val cases = vectors().getJSONArray("cases").objects()
    assertTrue("expected the shared cases", cases.size >= 25)
    for (c in cases) {
      val name = c.getString("name")
      val input = c.getJSONObject("input")
      // The mirror parser reads the same shape JS sends (plans, occurrences, balances, prefs).
      val mirror = InvestMirror.parse(input.toString())
      val due = input.getJSONArray("due").objects().map { InvestDue(it.getString("planId"), it.getString("date"), it.getString("kind")) }
      val result = VelnoraInvestRules.evaluateDue(mirror.plans, mirror.occurrences, mirror.balances, mirror.prefs, due, input.getLong("nowMs"))

      val expect = c.getJSONObject("expect")
      val notes = expect.getJSONArray("notifications").objects()
      assertEquals("$name: notification count", notes.size, result.notifications.size)
      notes.forEachIndexed { i, n ->
        val got = result.notifications[i]
        assertEquals("$name: key", n.getString("key"), got.key)
        assertEquals("$name: type", n.getString("type"), got.type)
        assertEquals("$name: title", n.getString("title"), got.title)
        assertEquals("$name: body", n.getString("body"), got.body)
        assertEquals("$name: plans", (0 until n.getJSONArray("planIds").length()).map { n.getJSONArray("planIds").getString(it) }, got.planIds)
      }
      val outs = expect.getJSONArray("outcomes").objects()
      assertEquals("$name: outcomes", outs.map { listOf(it.getString("planId"), it.getString("date"), it.getString("kind"), it.getString("outcome")) },
        result.outcomes.map { listOf(it.planId, it.date, it.kind, it.outcome) })
    }
  }

  @Test
  fun moneyFormattingMatches() {
    for (m in vectors().getJSONArray("money").objects()) {
      val f = m.getJSONObject("money")
      val money = InvestMoney(f.getString("symbol"), f.getString("groupSeparator"), f.getBoolean("indianGrouping"))
      assertEquals(m.getString("expect"), VelnoraInvestRules.formatMoney(m.getLong("paise"), money))
    }
  }

  @Test
  fun malformedHandOverIsRejected() {
    for (bad in listOf("", "{}", "{\"plans\":[]}", "{\"plans\":[{}],\"occurrences\":[],\"prefs\":{}}")) {
      var threw = false
      try { InvestMirror.parse(bad) } catch (_: Exception) { threw = true }
      assertTrue("should reject: $bad", threw)
    }
  }
}
