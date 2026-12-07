package com.velnora.sms

import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.abs
import kotlin.math.max

/**
 * Investment balance-check rules, evaluated when an alarm fires (the app may be closed). Pure: no Android calls.
 *
 * This is the twin of src/investments/checkRules.ts and must behave identically: both are tested against the same
 * cases (src/investments/__tests__/checkVectors.json, run here by VelnoraInvestRulesTest). Change both, add a case.
 *
 * - required = every plan debited from that account on that date + the largest buffer among them, counted once;
 * - smart: fresh reliable balance below required -> one low-balance alert; at or above -> silence (or a plain reminder
 *   if asked); stale, unreliable or missing -> never a claim either way, only an optional neutral note;
 * - reminder: plain reminder; manual: ask to check the balance. A notification never marks anything paid.
 */
data class InvestPlan(
  val id: String, val name: String, val amountPaise: Long, val frequency: String, val accountId: String?, val accountLabel: String,
  val bufferPaise: Long, val mode: String, val platformLabel: String, val word: String, val reminderTime: String,
)
data class InvestBalance(val amountPaise: Long, val capturedAtMs: Long, val reliable: Boolean, val estimated: Boolean = false)
data class InvestMoney(val symbol: String, val groupSeparator: String, val indianGrouping: Boolean)
data class InvestPrefs(val staleHours: Int, val unknownAlert: Boolean, val generalReminder: Boolean, val advanceReminder: Boolean, val money: InvestMoney)
data class InvestOccurrence(val planId: String, val date: String)
data class InvestDue(val planId: String, val date: String, val kind: String)
/** date and kind are native-only (the check log needs them); the TypeScript twin carries them in the key. */
data class InvestNotification(val key: String, val type: String, val title: String, val body: String, val planIds: List<String>, val date: String = "", val kind: String = "")
data class InvestOutcome(val planId: String, val date: String, val kind: String, val outcome: String)
data class InvestResult(val notifications: List<InvestNotification>, val outcomes: List<InvestOutcome>)

/** The copy JS hands over (see src/investments/alarmMirror.ts). */
data class InvestMirror(
  val owner: String, val plans: List<InvestPlan>, val occurrences: List<InvestOccurrence>, val balances: Map<String, InvestBalance>, val prefs: InvestPrefs,
) {
  companion object {
    /** Throws on anything malformed, so a bad hand-over never replaces a good copy. */
    fun parse(json: String): InvestMirror {
      val o = JSONObject(json)
      val plans = o.getJSONArray("plans").objects().map { p ->
        InvestPlan(
          id = p.getString("id"), name = p.getString("name"), amountPaise = p.getLong("amountPaise"), frequency = p.getString("frequency"),
          accountId = if (p.isNull("accountId")) null else p.getString("accountId"), accountLabel = p.optString("accountLabel", ""),
          bufferPaise = p.optLong("bufferPaise", 0), mode = p.getString("mode"), platformLabel = p.optString("platformLabel", ""),
          word = p.optString("word", "investment"), reminderTime = p.optString("reminderTime", "09:00"),
        )
      }
      val occurrences = o.getJSONArray("occurrences").objects().map { InvestOccurrence(it.getString("planId"), it.getString("date")) }
      val balances = HashMap<String, InvestBalance>()
      val b = o.optJSONObject("balances") ?: JSONObject()
      for (key in b.keys()) {
        val v = b.getJSONObject(key)
        balances[key] = InvestBalance(v.getLong("amountPaise"), v.getLong("capturedAtMs"), v.getBoolean("reliable"), v.optBoolean("estimated", false))
      }
      return InvestMirror(o.optString("owner", ""), plans, occurrences, balances, parsePrefs(o.getJSONObject("prefs")))
    }

    fun parsePrefs(p: JSONObject): InvestPrefs {
      val m = p.getJSONObject("money")
      return InvestPrefs(
        staleHours = p.getInt("staleHours"), unknownAlert = p.getBoolean("unknownAlert"), generalReminder = p.getBoolean("generalReminder"),
        advanceReminder = p.optBoolean("advanceReminder", false),
        money = InvestMoney(m.getString("symbol"), m.getString("groupSeparator"), m.getBoolean("indianGrouping")),
      )
    }

    private fun JSONArray.objects(): List<JSONObject> = (0 until length()).map { getJSONObject(it) }
  }
}

object VelnoraInvestRules {
  private const val HOUR_MS = 3_600_000L

  fun formatMoney(paise: Long, m: InvestMoney): String {
    val sign = if (paise < 0) "-" else ""
    val a = abs(paise)
    val whole = (a / 100).toString()
    val frac = a % 100
    val sep = m.groupSeparator
    val grouped = when {
      whole.length <= 3 -> whole
      m.indianGrouping -> groupFromRight(whole.dropLast(3), 2, sep) + sep + whole.takeLast(3)
      else -> groupFromRight(whole, 3, sep)
    }
    return sign + m.symbol + grouped + (if (frac != 0L) "." + frac.toString().padStart(2, '0') else "")
  }

  private fun groupFromRight(digits: String, size: Int, sep: String): String {
    val parts = ArrayList<String>()
    var end = digits.length
    while (end > 0) { val start = max(0, end - size); parts.add(0, digits.substring(start, end)); end = start }
    return parts.joinToString(sep)
  }

  fun ageText(ageMs: Long): String {
    val min = ageMs / 60_000
    if (min < 1) return "just now"
    if (min < 60) return "$min min ago"
    val h = min / 60
    if (h < 24) return "$h h ago"
    val d = h / 24
    return "$d day${if (d == 1L) "" else "s"} ago"
  }

  fun balanceState(b: InvestBalance?, nowMs: Long, staleHours: Int): String {
    if (b == null || !b.reliable) return "unknown"
    return if (max(0L, nowMs - b.capturedAtMs) > staleHours * HOUR_MS) "stale" else "fresh"
  }

  data class Requirement(val plans: List<InvestPlan>, val investPaise: Long, val bufferPaise: Long, val requiredPaise: Long)

  private val byName = Comparator<InvestPlan> { a, b -> a.name.compareTo(b.name).let { if (it != 0) it else a.id.compareTo(b.id) } }

  fun requirementFor(plans: List<InvestPlan>, occurrences: List<InvestOccurrence>, accountId: String, date: String): Requirement {
    val ids = occurrences.filter { it.date == date }.map { it.planId }.toSet()
    val day = plans.filter { it.accountId == accountId && it.id in ids }.sortedWith(byName)
    val invest = day.sumOf { it.amountPaise }
    val buffer = day.maxOfOrNull { it.bufferPaise } ?: 0L
    return Requirement(day, invest, max(0L, buffer), invest + max(0L, buffer))
  }

  private class Group(val accountId: String?, val date: String, val kind: String) { val plans = ArrayList<InvestPlan>() }

  fun evaluateDue(
    plans: List<InvestPlan>, occurrences: List<InvestOccurrence>, balances: Map<String, InvestBalance>, prefs: InvestPrefs, due: List<InvestDue>, nowMs: Long,
  ): InvestResult {
    val byId = plans.associateBy { it.id }
    fun money(p: Long) = formatMoney(p, prefs.money)
    val notifications = ArrayList<InvestNotification>()
    val outcomes = ArrayList<InvestOutcome>()
    val seen = HashSet<String>()
    val groups = LinkedHashMap<String, Group>()
    for (e in due) {
      val plan = byId[e.planId] ?: continue
      if (!seen.add("${e.planId}|${e.date}|${e.kind}")) continue
      val gk = "${if (plan.accountId != null) "acct:${plan.accountId}" else "plan:${plan.id}"}|${e.date}|${e.kind}"
      groups.getOrPut(gk) { Group(plan.accountId, e.date, e.kind) }.plans.add(plan)
    }

    for (gk in groups.keys.sorted()) {
      val g = groups.getValue(gk)
      val whenWord = if (g.kind == "advance") "tomorrow" else "today"
      val whenCap = if (g.kind == "advance") "Tomorrow" else "Today"
      val sorted = g.plans.sortedWith(byName)
      val acct = sorted[0].accountLabel
      fun out(p: InvestPlan, outcome: String) { outcomes.add(InvestOutcome(p.id, g.date, g.kind, outcome)) }
      fun push(type: String, title: String, body: String, ps: List<InvestPlan>) { notifications.add(InvestNotification("$type|$gk", type, title, body, ps.map { it.id }, g.date, g.kind)) }
      fun subject(ps: List<InvestPlan>): String = if (ps.size == 1) "${ps[0].name} (${money(ps[0].amountPaise)}) is"
        else "${ps.joinToString(", ") { "${it.name} ${money(it.amountPaise)}" }} (${money(ps.sumOf { it.amountPaise })} in total) are"

      val smart = sorted.filter { it.mode == "smart" }
      val reminder = sorted.filter { it.mode == "reminder" }
      val manual = sorted.filter { it.mode == "manual" }

      if (smart.isNotEmpty()) {
        if (g.accountId == null) {
          for (p in smart) {
            if (prefs.unknownAlert) {
              push("unknown", "${p.name}: no bank account to check", "${p.name} (${money(p.amountPaise)}) is due $whenWord, but it has no bank account for Velnora to check. Choose one in Velnora.", listOf(p))
              out(p, "unknown")
            } else out(p, "unknown_silent")
          }
        } else {
          val req = requirementFor(plans, occurrences, g.accountId, g.date)
          val bal = balances[g.accountId]
          val state = balanceState(bal, nowMs, prefs.staleHours)
          if (state != "fresh") {
            if (prefs.unknownAlert) {
              val why = when {
                bal == null -> "No $acct balance is saved in Velnora."
                !bal.reliable -> "The last $acct balance couldn't be verified."
                else -> "The last $acct balance is from ${ageText(max(0L, nowMs - bal.capturedAtMs))}."
              }
              push("unknown", "Couldn't verify your $acct balance", "$why ${subject(smart)} due $whenWord. Update the balance in Velnora so it can check for you.", smart)
              for (p in smart) out(p, "unknown")
            } else for (p in smart) out(p, "unknown_silent")
          } else if (bal!!.amountPaise < req.requiredPaise) {
            val breakdown = if (req.plans.size == 1) {
              val p = req.plans[0]
              "your ${money(p.amountPaise)} ${freqWord(p.frequency)} ${p.word} (${p.name}) $whenWord"
            } else "$whenWord's investments: ${req.plans.joinToString(", ") { "${it.name} ${money(it.amountPaise)}" }}"
            val bufferNote = if (req.bufferPaise > 0) " (${money(req.investPaise)} + ${money(req.bufferPaise)} safety buffer)" else ""
            push(
              "low", "$acct balance may be too low",
              "Your $acct balance may be insufficient for $breakdown. Please maintain at least ${money(req.requiredPaise)} in this account$bufferNote. ${if (bal.estimated) "Estimated balance" else "Last balance"}: ${money(bal.amountPaise)}, ${ageText(max(0L, nowMs - bal.capturedAtMs))}.",
              smart,
            )
            for (p in smart) out(p, "low")
            val smartIds = smart.map { it.id }.toSet()
            for (p in req.plans) if (p.mode == "smart" && p.id !in smartIds) out(p, "covered")
          } else if (prefs.generalReminder) {
            push(
              "ok", "$whenCap: ${if (smart.size == 1) "${money(smart[0].amountPaise)} ${smart[0].name}" else "${smart.size} investments"}",
              "${subject(smart)} due $whenWord, paid from $acct. Your ${if (bal.estimated) "estimated" else "last"} $acct balance (${money(bal.amountPaise)}, ${ageText(max(0L, nowMs - bal.capturedAtMs))}) covers it. Velnora doesn't make the payment.",
              smart,
            )
            for (p in smart) out(p, "ok")
          } else for (p in smart) out(p, "sufficient")
        }
      }

      if (reminder.isNotEmpty()) {
        val where = reminder.map { it.platformLabel }.distinct().joinToString(", ")
        push(
          "reminder", "$whenCap: ${if (reminder.size == 1) "${money(reminder[0].amountPaise)} ${reminder[0].name}" else "${reminder.size} investments"}",
          "${subject(reminder)} due $whenWord on $where${if (g.accountId != null) ", paid from $acct" else ""}. This is a reminder only: Velnora doesn't make the payment.",
          reminder,
        )
        for (p in reminder) out(p, "reminder")
      }

      if (manual.isNotEmpty()) {
        val need = g.accountId?.let { requirementFor(plans, occurrences, it, g.date) }
        val amount = need?.requiredPaise ?: manual.sumOf { it.amountPaise }
        val bufferNote = if (need != null && need.bufferPaise > 0) " (including a ${money(need.bufferPaise)} safety buffer)" else ""
        push(
          "confirm", if (g.accountId != null) "Check your $acct balance" else "Check your bank balance",
          "${subject(manual)} due $whenWord. Make sure ${if (g.accountId != null) acct else "the bank account"} has at least ${money(amount)}$bufferNote, then update the balance in Velnora.",
          manual,
        )
        for (p in manual) out(p, "confirm")
      }
    }
    return InvestResult(notifications, outcomes)
  }

  private fun freqWord(f: String) = when (f) { "weekly" -> "weekly"; "monthly" -> "monthly"; else -> "daily" }
}
