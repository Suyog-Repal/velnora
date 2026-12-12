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
import java.util.Calendar
import java.util.Locale

/** One inexact alarm for the next local morning. The mirror contains only
 * calendar days, never names, account identifiers, amounts or ledger data. */
object ScheduledPaymentAlarms {
  const val FIRE = "com.velnora.sms.action.PAYMENTS_DUE"
  private const val CHANNEL = "velnora_scheduled_payments"
  private const val ID = 7342
  private fun prefs(c: Context) = c.getSharedPreferences(CHANNEL, Context.MODE_PRIVATE)
  private fun notifications(c: Context) = c.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

  @Synchronized fun replace(c: Context, days: String): Boolean {
    val store = prefs(c)
    if (days != store.getString("days", "")) {
      store.edit().putString("days", days).apply()
      notifications(c).cancel(ID)
    }
    return schedule(c, false)
  }

  @Synchronized fun schedule(c: Context, fire: Boolean): Boolean {
    return try {
      val alarms = c.getSystemService(Context.ALARM_SERVICE) as AlarmManager
      val intent = Intent(FIRE).setClass(c, VelnoraCheckInReceiver::class.java)
      val alarm = PendingIntent.getBroadcast(c, ID, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
      val store = prefs(c)
      val now = System.currentTimeMillis()
      val today = String.format(Locale.US, "%tF", now)
      val days = store.getString("days", "").orEmpty().split(",")
      val armed = store.getString("armed", null)
      var next: String? = null
      var at = 0L
      for (day in days) {
        if (day < today || day.length != 10 || day == store.getString("sent", null)) continue
        val date = Calendar.getInstance().apply {
          clear()
          set(day.take(4).toInt(), day.substring(5, 7).toInt() - 1, day.takeLast(2).toInt(), 9, 0)
        }
        if (date.timeInMillis <= now) {
          if (day == armed && fire) {
            store.edit().putString("sent", day).apply()
            runCatching { post(c) }
            continue
          }
          if (day != armed) continue
        }
        next = day
        at = maxOf(now + 1000L, date.timeInMillis)
        break
      }
      store.edit().putString("armed", next).apply()
      if (next == null) alarms.cancel(alarm)
      else alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, alarm)
      true
    } catch (_: Exception) { false }
  }

  private fun post(c: Context) {
    val manager = notifications(c)
    if (Build.VERSION.SDK_INT >= 24 && !manager.areNotificationsEnabled()) return
    val builder = if (Build.VERSION.SDK_INT >= 26) {
      manager.createNotificationChannel(NotificationChannel(CHANNEL, "Scheduled payments", NotificationManager.IMPORTANCE_DEFAULT))
      Notification.Builder(c, CHANNEL)
    } else @Suppress("DEPRECATION") Notification.Builder(c)
    val target = c.packageManager.getLaunchIntentForPackage(c.packageName)?.component ?: return
    val open = Intent(Intent.ACTION_VIEW, Uri.parse("velnora://scheduled-payments")).setComponent(target)
      .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
    val pending = PendingIntent.getActivity(c, ID, open, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    manager.notify(ID, builder.setSmallIcon(c.applicationInfo.icon)
      .setContentTitle("Payment due tomorrow").setContentText("Open Velnora to review your scheduled payments.")
      .setContentIntent(pending).setVisibility(Notification.VISIBILITY_PRIVATE).setAutoCancel(true).build())
  }
}
