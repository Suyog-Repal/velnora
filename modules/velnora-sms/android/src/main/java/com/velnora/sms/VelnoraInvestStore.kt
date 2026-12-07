package com.velnora.sms

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper

/**
 * App-private store for investment reminders, owned by native code only (Velnora's own database stays with JS: two
 * SQLite copies writing one file in one process can corrupt it). Holds:
 *  - the copy JS hands over (one JSON document: plans, their dates, latest balances, options), replaced whole;
 *  - the check log, one row per (plan, date, kind): what was decided and whether a notification was posted. It is what
 *    stops a check from running twice (after a reboot, an edit or a rebuilt schedule). A row means "checked", never
 *    "paid": nothing here knows whether an investment went through.
 * No message content; amounts and names only as the person typed them for their own plans.
 */
class VelnoraInvestStore private constructor(context: Context) :
  SQLiteOpenHelper(context.applicationContext, "velnora_invest_alarms.db", null, 1) {

  override fun onCreate(db: SQLiteDatabase) {
    db.execSQL("CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT)")
    db.execSQL(
      """CREATE TABLE check_log (
        plan_id TEXT NOT NULL,
        scheduled_date TEXT NOT NULL,
        kind TEXT NOT NULL,
        outcome TEXT NOT NULL,
        posted INTEGER NOT NULL DEFAULT 0,
        checked_at INTEGER NOT NULL,
        PRIMARY KEY (plan_id, scheduled_date, kind)
      )""",
    )
    db.execSQL("CREATE INDEX idx_check_log_time ON check_log(checked_at)")
  }

  override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) = Unit

  private fun setMeta(db: SQLiteDatabase, key: String, value: String?) {
    if (value == null) db.delete("meta", "key = ?", arrayOf(key))
    else db.insertWithOnConflict("meta", null, ContentValues().apply { put("key", key); put("value", value) }, SQLiteDatabase.CONFLICT_REPLACE)
  }

  private fun meta(key: String): String? =
    readableDatabase.rawQuery("SELECT value FROM meta WHERE key = ?", arrayOf(key)).use { c -> if (c.moveToFirst()) c.getString(0) else null }

  /** Validates first: a malformed hand-over keeps the previous copy. */
  @Synchronized
  fun replace(json: String): InvestMirror {
    val parsed = InvestMirror.parse(json)
    val db = writableDatabase
    db.beginTransaction()
    try {
      setMeta(db, KEY_MIRROR, json)
      setMeta(db, KEY_OWNER, parsed.owner)
      db.setTransactionSuccessful()
    } finally {
      db.endTransaction()
    }
    return parsed
  }

  @Synchronized
  fun mirror(): InvestMirror? = try { meta(KEY_MIRROR)?.let { InvestMirror.parse(it) } } catch (_: Exception) { null }

  @Synchronized
  fun owner(): String? = meta(KEY_OWNER)

  @Synchronized
  fun setNextAt(ms: Long?) { setMeta(writableDatabase, KEY_NEXT_AT, ms?.toString()) }

  @Synchronized
  fun nextAt(): Long? = meta(KEY_NEXT_AT)?.toLongOrNull()

  /** The (plan|date|kind) keys already checked, within the window that can still come due. */
  @Synchronized
  fun checkedKeys(sinceMs: Long): Set<String> {
    val out = HashSet<String>()
    readableDatabase.rawQuery("SELECT plan_id, scheduled_date, kind FROM check_log WHERE checked_at >= ?", arrayOf(sinceMs.toString())).use { c ->
      while (c.moveToNext()) out.add(key(c.getString(0), c.getString(1), c.getString(2)))
    }
    return out
  }

  /** First write wins: a check is recorded once and never overwritten by a later duplicate. `posted` holds key()s. */
  @Synchronized
  fun record(outcomes: List<InvestOutcome>, posted: Set<String>, now: Long) {
    val db = writableDatabase
    db.beginTransaction()
    try {
      for (o in outcomes) {
        db.execSQL(
          "INSERT OR IGNORE INTO check_log (plan_id, scheduled_date, kind, outcome, posted, checked_at) VALUES (?, ?, ?, ?, ?, ?)",
          arrayOf<Any?>(o.planId, o.date, o.kind, o.outcome, if (key(o.planId, o.date, o.kind) in posted) 1 else 0, now),
        )
      }
      db.execSQL("DELETE FROM check_log WHERE checked_at < ?", arrayOf<Any?>(now - KEEP_MS))
      db.setTransactionSuccessful()
    } finally {
      db.endTransaction()
    }
  }

  /** Newest first, for the plan screen ("checked 7 Dec: balance enough, no alert"). */
  @Synchronized
  fun recent(planId: String?, limit: Int): List<Map<String, Any?>> {
    val out = ArrayList<Map<String, Any?>>()
    val where = if (planId != null) "WHERE plan_id = ?" else ""
    val args = if (planId != null) arrayOf(planId, limit.toString()) else arrayOf(limit.toString())
    readableDatabase.rawQuery("SELECT plan_id, scheduled_date, kind, outcome, posted, checked_at FROM check_log $where ORDER BY checked_at DESC LIMIT ?", args).use { c ->
      while (c.moveToNext()) {
        out.add(mapOf("planId" to c.getString(0), "date" to c.getString(1), "kind" to c.getString(2), "outcome" to c.getString(3), "posted" to (c.getInt(4) == 1), "checkedAt" to c.getLong(5).toDouble()))
      }
    }
    return out
  }

  companion object {
    private const val KEY_MIRROR = "mirror"
    private const val KEY_OWNER = "owner"
    private const val KEY_NEXT_AT = "next_at"
    /** The log is kept 60 days: long enough for the plan screen and to cover any check that can still come due. */
    private const val KEEP_MS = 60L * 24 * 3_600_000

    fun key(planId: String, date: String, kind: String) = "$planId|$date|$kind"

    @Volatile private var instance: VelnoraInvestStore? = null
    fun get(context: Context): VelnoraInvestStore = instance ?: synchronized(this) { instance ?: VelnoraInvestStore(context).also { instance = it } }
  }
}
