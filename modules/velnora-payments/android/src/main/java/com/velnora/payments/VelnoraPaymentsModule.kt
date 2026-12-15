package com.velnora.payments

import android.content.Intent
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class VelnoraPaymentsModule : Module() {
  private val supported = linkedMapOf(
    "com.google.android.apps.nbu.paisa.user" to "Google Pay",
    "com.phonepe.app" to "PhonePe",
    "net.one97.paytm" to "Paytm",
    "com.dreamplug.androidapp" to "CRED",
    "in.org.npci.upiapp" to "BHIM",
    "in.amazon.mShop.android.shopping" to "Amazon Pay",
  )

  override fun definition() = ModuleDefinition {
    Name("VelnoraPayments")

    Function("installedApps") {
      val context = appContext.reactContext ?: return@Function emptyList<Map<String, String>>()
      val pm = context.packageManager
      supported.mapNotNull { (packageName, label) ->
        if (pm.getLaunchIntentForPackage(packageName) == null) return@mapNotNull null
        mapOf("packageName" to packageName, "label" to label)
      }
    }

    Function("openApp") { packageName: String ->
      val context = appContext.reactContext ?: return@Function false
      if (!supported.containsKey(packageName)) return@Function false
      val intent = context.packageManager.getLaunchIntentForPackage(packageName) ?: return@Function false
      try {
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        context.startActivity(intent)
        true
      } catch (_: Exception) { false }
    }
  }
}
