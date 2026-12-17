package com.velnora.welcome

import android.graphics.Color
import android.os.Build
import android.view.Window
import androidx.core.view.WindowCompat
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class VelnoraWelcomeBarsModule : Module() {
  private data class PreviousStyle(val window: Window, val darkIcons: Boolean, val enforceContrast: Boolean, val background: Int)

  private var previousStyle: PreviousStyle? = null

  override fun definition() = ModuleDefinition {
    Name("VelnoraWelcomeBars")

    AsyncFunction("setWelcomeStyle") { darkIcons: Boolean, background: String ->
      val window = appContext.currentActivity?.window ?: return@AsyncFunction
      if (previousStyle?.window !== window) {
        restore()
        previousStyle = PreviousStyle(
          window,
          WindowCompat.getInsetsController(window, window.decorView).isAppearanceLightNavigationBars,
          Build.VERSION.SDK_INT >= 29 && window.isNavigationBarContrastEnforced,
          window.navigationBarColor,
        )
      }
      if (Build.VERSION.SDK_INT >= 29) {
        window.isNavigationBarContrastEnforced = false
      } else {
        window.navigationBarColor = Color.parseColor(background)
      }
      WindowCompat.getInsetsController(window, window.decorView).isAppearanceLightNavigationBars = darkIcons
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("restore") { restore() }.runOnQueue(Queues.MAIN)
    OnActivityDestroys { restore() }
  }

  private fun restore() {
    val previous = previousStyle ?: return
    previousStyle = null
    val window = previous.window
    if (Build.VERSION.SDK_INT >= 29) {
      window.isNavigationBarContrastEnforced = previous.enforceContrast
    } else {
      window.navigationBarColor = previous.background
    }
    WindowCompat.getInsetsController(window, window.decorView).isAppearanceLightNavigationBars = previous.darkIcons
  }
}
