package com.velnora.sms

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings

/**
 * Investment reminders, run entirely natively so they work with Velnora closed: one alarm for the next check; when it
 * fires, the due checks are evaluated against the copy JS handed over (VelnoraInvestRules), notifications are posted,
 * every check is logged once, and the next alarm is set.
 *
 * Exact alarms are used when Android allows them (SCHEDULE_EXACT_ALARM, which the person can refuse); otherwise an
 * inexact alarm that may run late, which the grace window absorbs. Re-armed at every hand-over, fire, reboot, app update,
 * clock or timezone change, and when exact-alarm permission changes. Never logs notification content.
 */
object VelnoraInvestAlarms {
  const val CHANNEL_ID = "velnora_investments"
  const val ACTION_FIRE = "com.velnora.sms.action.INVEST_FIRE"
  const val LINK = "velnora://investments"
  private const val REQUEST_ALARM = 7400
  private const val REQUEST_OPEN = 7401
  private const val LOOKBACK_MS = 3L * 24 * 3_600_000

  private fun alarmIntent(context: Context): PendingIntent =
    PendingIntent.getBroadcast(
      context, REQUEST_ALARM, Intent(ACTION_FIRE).setClass(context, VelnoraInvestReceiver::class.java),
      PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )

  fun canScheduleExact(context: Context): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return true
    return try { (context.getSystemService(Context.ALARM_SERVICE) as AlarmManager).canScheduleExactAlarms() } catch (_: Throwable) { false }
  }

  /** Stores the new copy and re-arms. False if it was malformed (the previous copy stays). */
  @Synchronized
  fun replace(context: Context, json: String): Boolean {
    val app = context.applicationContext
    return try {
      VelnoraInvestStore.get(app).replace(json)
      schedule(app)
      true
    } catch (_: Throwable) {
      false
    }
  }

  /** Idempotent: always replaces the single pending alarm. */
  @Synchronized
  fun schedule(context: Context, now: Long = System.currentTimeMillis(), notBefore: Long = Long.MIN_VALUE) {
    val app = context.applicationContext
    val alarms = app.getSystemService(Context.ALARM_SERVICE) as AlarmManager
    try {
      val store = VelnoraInvestStore.get(app)
      val mirror = store.mirror()
      val next = if (mirror == null || mirror.plans.isEmpty()) null
        else VelnoraInvestTiming.next(mirror, store.checkedKeys(now - LOOKBACK_MS), now, notBefore)
      store.setNextAt(next)
      if (next == null) { alarms.cancel(alarmIntent(app)); return }
      try {
        if (canScheduleExact(app)) alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, alarmIntent(app))
        else alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, alarmIntent(app))
      } catch (_: SecurityException) {
        // Exact permission withdrawn between the check and the call.
        alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, alarmIntent(app))
      }
    } catch (_: Throwable) {
      // Re-armed at the next app start, hand-over, boot or time change.
    }
  }

  /** The alarm fired: run every due check once, then set the next alarm. */
  @Synchronized
  fun fire(context: Context, now: Long = System.currentTimeMillis()) {
    val app = context.applicationContext
    try {
      val store = VelnoraInvestStore.get(app)
      val mirror = store.mirror()
      if (mirror != null) {
        val due = VelnoraInvestTiming.due(mirror, store.checkedKeys(now - LOOKBACK_MS), now)
        if (due.isNotEmpty()) {
          val result = VelnoraInvestRules.evaluateDue(
            mirror.plans, mirror.occurrences, mirror.balances, mirror.prefs, due.map { InvestDue(it.planId, it.date, it.kind) }, now,
          )
          val posted = HashSet<String>()
          for (n in result.notifications) {
            if (post(app, n)) n.planIds.forEach { posted.add(VelnoraInvestStore.key(it, n.date, n.kind)) }
          }
          store.record(result.outcomes, posted, now)
        }
      }
    } catch (_: Throwable) {
      // Fall through: the next alarm is still set, skipping what was due now so a failure cannot loop.
    }
    schedule(app, now, notBefore = now + VelnoraInvestTiming.EARLY_MS)
  }

  private fun builder(context: Context): Notification.Builder =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) Notification.Builder(context, CHANNEL_ID) else @Suppress("DEPRECATION") Notification.Builder(context)

  /** One notification per account, date, kind and type; the same key replaces rather than stacks. */
  private fun post(context: Context, n: InvestNotification): Boolean {
    return try {
      val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N && !manager.areNotificationsEnabled()) return false
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        manager.createNotificationChannel(
          NotificationChannel(CHANNEL_ID, "Investment reminders", NotificationManager.IMPORTANCE_DEFAULT).apply {
            description = "Balance checks and reminders for your investment plans. Velnora never makes the payment."
            lockscreenVisibility = Notification.VISIBILITY_PRIVATE
          },
        )
        if (manager.getNotificationChannel(CHANNEL_ID)?.importance == NotificationManager.IMPORTANCE_NONE) return false
      }
      val component = context.packageManager.getLaunchIntentForPackage(context.packageName)?.component ?: return false
      val open = Intent(Intent.ACTION_VIEW, Uri.parse(LINK)).setComponent(component)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
      val tap = PendingIntent.getActivity(context, REQUEST_OPEN, open, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
      // The lock screen shows no amounts or bank names.
      val hidden = builder(context).setSmallIcon(context.applicationInfo.icon).setContentTitle("Investment reminder").build()
      val notification = builder(context)
        .setSmallIcon(context.applicationInfo.icon)
        .setContentTitle(n.title)
        .setContentText(n.body)
        .setStyle(Notification.BigTextStyle().bigText(n.body))
        .setVisibility(Notification.VISIBILITY_PRIVATE)
        .setPublicVersion(hidden)
        .setAutoCancel(true)
        .setContentIntent(tap)
        .build()
      manager.notify(n.key.hashCode(), notification)
      true
    } catch (_: Throwable) {
      false
    }
  }

  fun openExactAlarmSettings(context: Context): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return false
    return try {
      context.startActivity(Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, Uri.parse("package:${context.packageName}")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
      true
    } catch (_: Throwable) {
      false
    }
  }

  fun isIgnoringBatteryOptimizations(context: Context): Boolean = try {
    (context.getSystemService(Context.POWER_SERVICE) as PowerManager).isIgnoringBatteryOptimizations(context.packageName)
  } catch (_: Throwable) {
    false
  }

  /** The system list of battery-optimised apps (no special permission needed); the app's own page as a fallback. */
  fun openBatterySettings(context: Context): Boolean {
    val intents = listOf(
      Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS),
      Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:${context.packageName}")),
    )
    for (intent in intents) {
      try { context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); return true } catch (_: Throwable) {}
    }
    return false
  }

  fun status(context: Context): Map<String, Any?> {
    val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    val store = VelnoraInvestStore.get(context.applicationContext)
    val channelOff = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && manager.getNotificationChannel(CHANNEL_ID)?.importance == NotificationManager.IMPORTANCE_NONE
    return mapOf(
      "notificationsEnabled" to ((Build.VERSION.SDK_INT < Build.VERSION_CODES.N || manager.areNotificationsEnabled()) && !channelOff),
      "exactAlarms" to canScheduleExact(context),
      "exactAlarmsAdjustable" to (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S),
      "ignoringBatteryOptimizations" to isIgnoringBatteryOptimizations(context),
      "nextAtMs" to store.nextAt()?.toDouble(),
      "planCount" to (store.mirror()?.plans?.size ?: 0),
    )
  }
}
