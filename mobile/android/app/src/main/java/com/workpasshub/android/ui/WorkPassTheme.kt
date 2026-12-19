package com.workpasshub.android.ui

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.view.ContextThemeWrapper
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.*
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.view.WindowInsetsControllerCompat
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.workpasshub.android.R

private val Light = lightColorScheme(
    primary = Color(0xFF08756B), onPrimary = Color.White, primaryContainer = Color(0xFFD3F4EC), onPrimaryContainer = Color(0xFF124D45),
    secondary = Color(0xFF465D72), secondaryContainer = Color(0xFFDCE9ED), onSecondaryContainer = Color(0xFF24434D), background = Color(0xFFF5F8F7), surface = Color.White,
    onBackground = Color(0xFF192A38), onSurface = Color(0xFF192A38),
    surfaceVariant = Color(0xFFEAF0F1), onSurfaceVariant = Color(0xFF4C6268), outline = Color(0xFF78888E), outlineVariant = Color(0xFFD9E5E1),
    surfaceContainer = Color(0xFFEEF4F4), surfaceContainerLow = Color.White, surfaceContainerHigh = Color(0xFFEAF0F1), surfaceContainerHighest = Color(0xFFEAF0F1),
)
private val Dark = darkColorScheme(
    primary = Color(0xFF75D8C7), onPrimary = Color(0xFF003C35), primaryContainer = Color(0xFF005048), onPrimaryContainer = Color(0xFFB0F5E6),
    secondary = Color(0xFFA9C7D1), secondaryContainer = Color(0xFF2B4651), onSecondaryContainer = Color(0xFFD7ECF4),
    background = Color(0xFF101C24), surface = Color(0xFF182630), surfaceVariant = Color(0xFF263C46),
    onBackground = Color(0xFFE5EDF2), onSurface = Color(0xFFE5EDF2),
    onSurfaceVariant = Color(0xFFB9CCC9), outlineVariant = Color(0xFF3B504F),
    surfaceContainer = Color(0xFF192B35), surfaceContainerLow = Color(0xFF162630), surfaceContainerHigh = Color(0xFF223640), surfaceContainerHighest = Color(0xFF263C46),
)
// One shared shape scale keeps every module, dialog, field and card in the same visual family.
private val WorkspaceShapes = Shapes(
    extraSmall = RoundedCornerShape(6.dp), small = RoundedCornerShape(10.dp),
    medium = RoundedCornerShape(16.dp), large = RoundedCornerShape(22.dp), extraLarge = RoundedCornerShape(28.dp),
)

// Explicit line heights separate dense facts without shrinking text or disabling font scaling.
private val WorkspaceTypography = Typography(
    displayLarge = TextStyle(fontFamily = FontFamily.SansSerif, fontWeight = FontWeight.SemiBold, fontSize = 40.sp, lineHeight = 48.sp),
    displayMedium = TextStyle(fontFamily = FontFamily.SansSerif, fontWeight = FontWeight.SemiBold, fontSize = 34.sp, lineHeight = 42.sp),
    displaySmall = TextStyle(fontFamily = FontFamily.SansSerif, fontWeight = FontWeight.SemiBold, fontSize = 30.sp, lineHeight = 38.sp),
    headlineLarge = TextStyle(fontFamily = FontFamily.SansSerif, fontWeight = FontWeight.SemiBold, fontSize = 28.sp, lineHeight = 36.sp),
    headlineMedium = TextStyle(fontFamily = FontFamily.SansSerif, fontWeight = FontWeight.SemiBold, fontSize = 24.sp, lineHeight = 32.sp),
    headlineSmall = TextStyle(fontFamily = FontFamily.SansSerif, fontWeight = FontWeight.SemiBold, fontSize = 22.sp, lineHeight = 30.sp),
    titleLarge = TextStyle(fontFamily = FontFamily.SansSerif, fontWeight = FontWeight.SemiBold, fontSize = 20.sp, lineHeight = 28.sp),
    titleMedium = TextStyle(fontFamily = FontFamily.SansSerif, fontWeight = FontWeight.SemiBold, fontSize = 17.sp, lineHeight = 25.sp),
    titleSmall = TextStyle(fontFamily = FontFamily.SansSerif, fontWeight = FontWeight.Medium, fontSize = 15.sp, lineHeight = 22.sp),
    bodyLarge = TextStyle(fontFamily = FontFamily.SansSerif, fontSize = 16.sp, lineHeight = 26.sp),
    bodyMedium = TextStyle(fontFamily = FontFamily.SansSerif, fontSize = 14.sp, lineHeight = 22.sp),
    bodySmall = TextStyle(fontFamily = FontFamily.SansSerif, fontSize = 12.sp, lineHeight = 18.sp),
    labelLarge = TextStyle(fontFamily = FontFamily.SansSerif, fontWeight = FontWeight.Medium, fontSize = 14.sp, lineHeight = 20.sp),
    labelMedium = TextStyle(fontFamily = FontFamily.SansSerif, fontWeight = FontWeight.Medium, fontSize = 13.sp, lineHeight = 18.sp),
    labelSmall = TextStyle(fontFamily = FontFamily.SansSerif, fontWeight = FontWeight.Medium, fontSize = 11.sp, lineHeight = 16.sp),
)

@Composable fun WorkPassTheme(content: @Composable () -> Unit) {
    val activityContext = LocalContext.current
    val appContext = activityContext.applicationContext
    val preferences = remember(appContext) { ThemePreferences(appContext) }
    DisposableEffect(preferences) { onDispose { preferences.close() } }
    val mode by preferences.mode.collectAsStateWithLifecycle()
    val dark = mode.isDark(isSystemInDarkTheme())
    val appearance = remember(mode, dark, preferences) { AppearanceState(mode, dark, preferences::select) }
    // Native DatePickerDialog / TimePickerDialog read Android theme attributes instead of
    // Compose colors. Preserve the Activity and its locale/configuration while changing style.
    val nativeContext = remember(activityContext, dark) {
        ContextThemeWrapper(activityContext, if (dark) R.style.Theme_WorkPassHub_Native_Dark else R.style.Theme_WorkPassHub_Native_Light)
    }
    val view = LocalView.current
    if (!view.isInEditMode) SideEffect {
        (view.context.activity() as? ComponentActivity)?.let { activity ->
            activity.enableEdgeToEdge(
                statusBarStyle = SystemBarStyle.auto(android.graphics.Color.TRANSPARENT, android.graphics.Color.TRANSPARENT) { dark },
                navigationBarStyle = SystemBarStyle.auto(Light.background.toArgb(), Dark.background.toArgb()) { dark },
            )
            // On API 26-28 the system navigation scrim can follow the explicit app
            // theme while its icons still follow the device theme, making them unreadable.
            WindowInsetsControllerCompat(activity.window, view).isAppearanceLightNavigationBars = !dark
        }
    }
    CompositionLocalProvider(LocalAppearance provides appearance, LocalContext provides nativeContext) {
        MaterialTheme(colorScheme = if (dark) Dark else Light, shapes = WorkspaceShapes, typography = WorkspaceTypography) {
            // Full-screen feature pages inset their own surfaces. Paint beneath those insets
            // so transparent system bars never expose the Activity's default light background.
            Box(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)) { content() }
        }
    }
}

private tailrec fun Context.activity(): Activity? = when (this) {
    is Activity -> this
    is ContextWrapper -> baseContext.activity()
    else -> null
}
