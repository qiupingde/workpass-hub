package com.workpasshub.android.ui

import androidx.annotation.DrawableRes
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.Dp
import com.workpasshub.android.R

/** Decorative artwork never carries a permission, status, or financial meaning. */
@Composable internal fun WorkspaceArtwork(@DrawableRes resource: Int, modifier: Modifier = Modifier) {
    Image(painterResource(resource), contentDescription = null, contentScale = ContentScale.Fit, modifier = modifier)
}

internal enum class WorkspaceAccent { TEAL, SLATE, GOLD }

/** Accent colors distinguish navigation families, never approval or payment state. */
@Composable private fun workspaceAccentColors(accent: WorkspaceAccent): Pair<Color, Color> {
    val colors = MaterialTheme.colorScheme
    return when (accent) {
        WorkspaceAccent.TEAL -> colors.primaryContainer to colors.onPrimaryContainer
        WorkspaceAccent.SLATE -> colors.secondaryContainer to colors.onSecondaryContainer
        WorkspaceAccent.GOLD -> if (colors.surface.luminance() < 0.3f)
            Color(0xFF44391F) to Color(0xFFF0D69B)
        else Color(0xFFFFF2D7) to Color(0xFF76551D)
    }
}

@Composable internal fun WorkspaceIconBadge(
    icon: ImageVector,
    modifier: Modifier = Modifier,
    accent: WorkspaceAccent = WorkspaceAccent.TEAL,
    size: Dp = 40.dp,
    enabled: Boolean = true,
) {
    val (background, foreground) = workspaceAccentColors(accent)
    Surface(color = background.copy(alpha = if (enabled) 1f else 0.45f),
        shape = RoundedCornerShape(size * 0.3f), modifier = modifier.size(size)) {
        Box(contentAlignment = Alignment.Center) {
            Icon(icon, contentDescription = null, tint = foreground.copy(alpha = if (enabled) 1f else 0.45f), modifier = Modifier.size(size * 0.55f))
        }
    }
}

@Composable internal fun WorkspaceSectionHeading(
    title: String, icon: ImageVector, accent: WorkspaceAccent = WorkspaceAccent.TEAL,
) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        WorkspaceIconBadge(icon, accent = accent, size = 32.dp)
        Text(title, modifier = Modifier.weight(1f), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
    }
}

/** Decorative space collapses before it can compete with scaled text or primary actions. */
@Composable internal fun WorkspaceFeatureHeader(
    title: String,
    icon: ImageVector,
    accent: WorkspaceAccent = WorkspaceAccent.TEAL,
    @DrawableRes artwork: Int? = null,
) {
    val configuration = LocalConfiguration.current
    val compact = configuration.screenWidthDp < 360 || configuration.fontScale > 1.15f
    Surface(color = MaterialTheme.colorScheme.surfaceContainerLow, shape = RoundedCornerShape(22.dp),
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant), modifier = Modifier.fillMaxWidth()) {
        Row(Modifier.padding(if (compact) 14.dp else 18.dp), verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            if (compact) {
                WorkspaceIconBadge(icon, accent = accent, size = 32.dp)
                Text(title, modifier = Modifier.weight(1f), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
            } else {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    WorkspaceIconBadge(icon, accent = accent, size = 36.dp)
                    Text(title, style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.SemiBold)
                }
                if (artwork != null) WorkspaceArtwork(artwork, Modifier.size(88.dp))
            }
        }
    }
}

@Composable internal fun SignInIntroduction() {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Surface(color = MaterialTheme.colorScheme.primary, shape = RoundedCornerShape(14.dp), modifier = Modifier.size(44.dp)) {
            Box(contentAlignment = Alignment.Center) { Text("WP", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold, color = MaterialTheme.colorScheme.onPrimary) }
        }
        Text(stringResource(R.string.app_name), style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
    }
    WorkspaceArtwork(R.drawable.workday_hero, Modifier.fillMaxWidth().height(142.dp).padding(vertical = 12.dp).testTag("login-artwork"))
    Text(stringResource(R.string.tagline), style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.SemiBold)
    Spacer(Modifier.height(8.dp))
    Text(stringResource(R.string.sign_in_subtitle), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
}

@Composable internal fun WorkdayWelcome(name: String, role: String, date: String) {
    val compact = LocalConfiguration.current.screenWidthDp < 360 || LocalConfiguration.current.fontScale > 1.15f
    Surface(color = MaterialTheme.colorScheme.primaryContainer, shape = RoundedCornerShape(24.dp), modifier = Modifier.fillMaxWidth().testTag("home-welcome")) {
        Row(Modifier.padding(if (compact) 16.dp else 20.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("${stringResource(R.string.home)} · $date", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onPrimaryContainer)
                Text(stringResource(R.string.hello, name), style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.SemiBold, color = MaterialTheme.colorScheme.onPrimaryContainer, maxLines = if (compact) 3 else 4, overflow = TextOverflow.Ellipsis)
                Text(role, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onPrimaryContainer)
            }
            if (!compact) WorkspaceArtwork(R.drawable.hr_team_v16, Modifier.size(96.dp).testTag("home-artwork"))
        }
    }
}

@Composable internal fun WorkspaceEmptyCard(title: String, detail: String? = null, modifier: Modifier = Modifier,
    @DrawableRes artwork: Int? = R.drawable.workspace_empty, icon: ImageVector? = null, action: (@Composable () -> Unit)? = null) {
    val compact = LocalConfiguration.current.screenWidthDp < 360 || LocalConfiguration.current.fontScale > 1.15f
    Surface(color = MaterialTheme.colorScheme.surface, shape = RoundedCornerShape(22.dp), border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant), modifier = modifier.fillMaxWidth().testTag("workspace-empty")) {
        Column(Modifier.padding(if (compact) 18.dp else 24.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp)) {
            if (artwork != null) WorkspaceArtwork(artwork, Modifier.size(if (compact) 64.dp else 88.dp).testTag("empty-artwork"))
            else if (icon != null) WorkspaceIconBadge(icon, accent = WorkspaceAccent.SLATE, size = 40.dp)
            Text(title, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold, textAlign = TextAlign.Center)
            detail?.let { Text(it, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center) }
            action?.invoke()
        }
    }
}
