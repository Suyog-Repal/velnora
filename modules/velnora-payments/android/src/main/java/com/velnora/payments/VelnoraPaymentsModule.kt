package com.velnora.payments

import android.content.Intent
import android.net.Uri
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
      val context = appContext.reactContext ?: return@Function "unavailable"
      if (!supported.containsKey(packageName)) return@Function "unavailable"
      val intent = context.packageManager.getLaunchIntentForPackage(packageName) ?: return@Function "unavailable"
      try { context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); "opened" }
      catch (_: Exception) { "unavailable" }
    }

    /** Handoff only: opening a UPI screen never proves that a payment completed. */
    Function("openPayment") { packageName: String, link: String ->
      val context = appContext.reactContext ?: return@Function "unavailable"
      if (!supported.containsKey(packageName)) return@Function "unavailable"
      val uri = try { Uri.parse(link) } catch (_: Exception) { return@Function "invalid" }
      if (uri.scheme != "upi" || uri.host != "pay" || uri.getQueryParameter("pa").isNullOrBlank()) return@Function "invalid"
      val intent = Intent(Intent.ACTION_VIEW, uri).setPackage(packageName)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      if (intent.resolveActivity(context.packageManager) == null) return@Function "unsupported"
      try {
        context.startActivity(intent)
        "opened"
      } catch (_: Exception) { "unavailable" }
    }
  }
}
