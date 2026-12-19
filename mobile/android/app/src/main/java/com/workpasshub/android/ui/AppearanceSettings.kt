package com.workpasshub.android.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.workpasshub.android.R

data class AppearanceState(val mode: ThemeMode, val isDark: Boolean, val select: (ThemeMode) -> Unit)

val LocalAppearance = staticCompositionLocalOf<AppearanceState> {
    error("AppearanceSettings must be inside WorkPassTheme")
}

/** A compact settings row opens an accessible, full-width three-choice dialog. */
@Composable fun AppearanceSettings(modifier: Modifier = Modifier) {
    val appearance = LocalAppearance.current
    var open by remember { mutableStateOf(false) }
    OutlinedCard(
        onClick = { open = true },
        modifier = modifier.fillMaxWidth().testTag("appearance-settings"),
        colors = CardDefaults.outlinedCardColors(containerColor = MaterialTheme.colorScheme.surface),
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
    ) {
        Row(
            Modifier.fillMaxWidth().padding(horizontal = 18.dp, vertical = 16.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(stringResource(R.string.appearance_title), style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
                Text(stringResource(appearance.mode.labelResource()), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            // A visual swatch stays decorative; the setting's label contains the spoken state.
            Surface(color = MaterialTheme.colorScheme.primaryContainer, shape = MaterialTheme.shapes.small, modifier = Modifier.size(32.dp)) {
                Row(Modifier.padding(6.dp)) {
                    Surface(color = MaterialTheme.colorScheme.primary, modifier = Modifier.weight(1f).fillMaxHeight(), content = {})
                    Surface(color = MaterialTheme.colorScheme.surface, modifier = Modifier.weight(1f).fillMaxHeight(), content = {})
                }
            }
        }
    }
    if (open) AlertDialog(
        onDismissRequest = { open = false },
        title = { Text(stringResource(R.string.appearance_title)) },
        text = {
            Column(Modifier.selectableGroup()) {
                Text(stringResource(R.string.appearance_description), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(bottom = 12.dp))
                ThemeMode.entries.forEach { mode ->
                    Row(
                        Modifier.fillMaxWidth().heightIn(min = 56.dp)
                            .testTag("appearance-option-${mode.storedValue}")
                            .selectable(selected = appearance.mode == mode, role = Role.RadioButton, onClick = { appearance.select(mode) })
                            .padding(vertical = 8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        RadioButton(selected = appearance.mode == mode, onClick = null)
                        Spacer(Modifier.width(12.dp))
                        Text(stringResource(mode.labelResource()), style = MaterialTheme.typography.bodyLarge, modifier = Modifier.weight(1f))
                    }
                }
            }
        },
        confirmButton = { TextButton(onClick = { open = false }, modifier = Modifier.testTag("appearance-done")) { Text(stringResource(R.string.appearance_done)) } },
    )
}

private fun ThemeMode.labelResource(): Int = when (this) {
    ThemeMode.SYSTEM -> R.string.appearance_system
    ThemeMode.LIGHT -> R.string.appearance_light
    ThemeMode.DARK -> R.string.appearance_dark
}
