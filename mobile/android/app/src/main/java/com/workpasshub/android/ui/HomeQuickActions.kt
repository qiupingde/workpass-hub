package com.workpasshub.android.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp

internal data class HomeAction(val title: String, val icon: ImageVector, val click: () -> Unit)

@Composable internal fun QuickActionRow(actions: List<HomeAction>, disabled: Boolean) {
    val compact = LocalConfiguration.current.screenWidthDp < 360 || LocalConfiguration.current.fontScale > 1.15f
    Row(horizontalArrangement = Arrangement.spacedBy(12.dp), modifier = Modifier.fillMaxWidth()) {
        actions.forEach { action ->
            val accent = when (action.icon) {
                WorkspaceIcons.Payroll -> WorkspaceAccent.GOLD
                WorkspaceIcons.Attendance, WorkspaceIcons.Review -> WorkspaceAccent.SLATE
                else -> WorkspaceAccent.TEAL
            }
            Card(onClick = action.click, enabled = !disabled, modifier = Modifier.weight(1f),
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface)) {
                if (compact) Row(Modifier.fillMaxWidth().padding(14.dp), verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    WorkspaceIconBadge(action.icon, accent = accent, enabled = !disabled)
                    Text(action.title, modifier = Modifier.weight(1f), style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Medium)
                    Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, null, modifier = Modifier.size(18.dp))
                } else Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
                        WorkspaceIconBadge(action.icon, accent = accent, enabled = !disabled)
                        Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, null, modifier = Modifier.size(18.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                    Text(action.title, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Medium)
                }
            }
        }
        if (actions.size == 1 && LocalConfiguration.current.screenWidthDp >= 360 && LocalConfiguration.current.fontScale <= 1.15f) Spacer(Modifier.weight(1f))
    }
}
