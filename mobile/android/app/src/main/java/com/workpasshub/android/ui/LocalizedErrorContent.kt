package com.workpasshub.android.ui

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.workpasshub.android.R
import com.workpasshub.android.i18n.AppLanguage

/** The old response stays available; disclosure only changes presentation, never a request. */
@Composable internal fun LocalizedErrorContent(message: String, sourceLanguage: String?) {
    val currentLanguage = LocalConfiguration.current.locales[0].language
    val foreignReply = sourceLanguage != null && sourceLanguage != currentLanguage &&
        friendlyMessageResource(message) == null && !message.startsWith("attendance_receipt:")
    var expanded by remember(message, sourceLanguage, currentLanguage) { mutableStateOf(false) }
    Column(Modifier.heightIn(max = 360.dp).verticalScroll(rememberScrollState()).testTag("server-error-scroll"), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (!foreignReply) Text(friendlyMessage(message))
        else {
            Text(stringResource(R.string.language_error_received))
            TextButton(onClick = { expanded = !expanded }, modifier = Modifier.testTag("server-error-details-toggle")) {
                Text(stringResource(if (expanded) R.string.language_hide_reply else R.string.language_view_reply))
            }
            if (expanded) {
                Text(stringResource(R.string.language_server_original, stringResource(AppLanguage.fromStored(sourceLanguage).languageLabel())),
                    style = MaterialTheme.typography.labelMedium)
                Text(message, modifier = Modifier.testTag("server-error-original"))
            }
        }
    }
}
