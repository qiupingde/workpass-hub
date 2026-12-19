package com.workpasshub.android.ui

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.workpasshub.android.R
import com.workpasshub.android.WorkPassApplication
import com.workpasshub.android.i18n.AppLanguage

/** Native-script names keep the language picker usable even after an accidental selection. */
@Composable fun LanguageSettings(modifier: Modifier = Modifier) {
    val context = LocalContext.current
    val languages = (context.applicationContext as WorkPassApplication).languages
    val current by languages.state.collectAsStateWithLifecycle()
    var open by remember { mutableStateOf(false) }
    var pending by remember(current.selected) { mutableStateOf(current.selected) }
    OutlinedCard(
        onClick = { pending = current.selected; open = true },
        modifier = modifier.fillMaxWidth().testTag("language-settings"),
        colors = CardDefaults.outlinedCardColors(containerColor = MaterialTheme.colorScheme.surface),
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
    ) {
        Column(Modifier.padding(horizontal = 18.dp, vertical = 16.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(stringResource(R.string.language_title), style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
            Text(stringResource(current.selected.languageLabel()), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
    if (open) AlertDialog(
        onDismissRequest = { open = false },
        title = { Text(stringResource(R.string.language_title)) },
        text = {
            Column(Modifier.heightIn(max = 400.dp).verticalScroll(rememberScrollState()).selectableGroup()) {
                Text(stringResource(R.string.language_description), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(bottom = 12.dp))
                AppLanguage.entries.forEach { language ->
                    Row(
                        Modifier.fillMaxWidth().heightIn(min = 56.dp).testTag("language-option-${language.tag}")
                            .selectable(selected = pending == language, role = Role.RadioButton, onClick = { pending = language })
                            .padding(vertical = 8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        RadioButton(selected = pending == language, onClick = null)
                        Spacer(Modifier.width(12.dp))
                        Text(stringResource(language.languageLabel()), style = MaterialTheme.typography.bodyLarge, modifier = Modifier.weight(1f))
                    }
                }
            }
        },
        confirmButton = {
            TextButton(onClick = {
                open = false
                context.findActivity()?.let { languages.select(pending, it) }
            }, modifier = Modifier.testTag("language-apply")) { Text(stringResource(R.string.language_apply)) }
        },
        dismissButton = { TextButton(onClick = { open = false }, modifier = Modifier.testTag("language-cancel")) { Text(stringResource(R.string.language_cancel)) } },
    )
}

internal fun AppLanguage.languageLabel(): Int = when (this) {
    AppLanguage.SYSTEM -> R.string.language_system
    AppLanguage.ENGLISH -> R.string.language_name_en
    AppLanguage.CHINESE -> R.string.language_name_zh
    AppLanguage.BENGALI -> R.string.language_name_bn
    AppLanguage.MALAY -> R.string.language_name_ms
    AppLanguage.THAI -> R.string.language_name_th
    AppLanguage.HINDI -> R.string.language_name_hi
    AppLanguage.BURMESE -> R.string.language_name_my
    AppLanguage.TAMIL -> R.string.language_name_ta
}

private tailrec fun Context.findActivity(): Activity? = when (this) {
    is Activity -> this
    is ContextWrapper -> baseContext.findActivity()
    else -> null
}
