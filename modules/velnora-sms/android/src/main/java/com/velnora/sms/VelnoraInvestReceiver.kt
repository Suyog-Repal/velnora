package com.velnora.sms

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/**
 * The investment alarm, plus the system events after which it must be set again: reboot, app update, clock and
 * timezone changes, and the exact-alarm permission being granted or withdrawn. Work runs off the main thread.
 */
class VelnoraInvestReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val app = context.applicationContext
    val action = intent.action ?: return
    if (action !in HANDLED) return
    val pending = goAsync()
    Thread {
      try {
        if (action == VelnoraInvestAlarms.ACTION_FIRE) VelnoraInvestAlarms.fire(app) else VelnoraInvestAlarms.schedule(app)
      } finally {
        pending.finish()
      }
    }.start()
  }

  companion object {
    private val HANDLED = setOf(
      VelnoraInvestAlarms.ACTION_FIRE,
      Intent.ACTION_BOOT_COMPLETED,
      Intent.ACTION_MY_PACKAGE_REPLACED,
      Intent.ACTION_TIMEZONE_CHANGED,
      Intent.ACTION_TIME_CHANGED,
      "android.app.action.SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED",
    )
  }
}
