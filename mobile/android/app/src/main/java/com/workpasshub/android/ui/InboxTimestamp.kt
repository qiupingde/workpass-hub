package com.workpasshub.android.ui

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import com.workpasshub.android.R
import com.workpasshub.android.i18n.AppLanguageRuntime
import com.workpasshub.android.ui.payroll.PayrollDateDisplay

/** A notification instant belongs to the current company, never the device time zone. */
internal fun inboxTimestamp(timestamp: Long, companyZone: String?, languageTag: String): String? =
    companyZone?.let { PayrollDateDisplay.instant(timestamp, it, languageTag = languageTag) }

/** Leave dates are business dates; unlike notification timestamps they never change with time zone. */
internal fun inboxDate(kind: String, date: String, languageTag: String): String =
    if (kind == "leave") PayrollDateDisplay.date(date, languageTag) ?: date else date

@Composable
internal fun InboxDate(kind: String, sourceType: String, date: String, modifier: Modifier = Modifier, languageTag: String = AppLanguageRuntime.currentTag()) {
    val displayed = inboxDate(kind, date, languageTag)
    Text(if (sourceType == "leave_evidence") "${stringResource(R.string.leave_evidence_due)}: $displayed" else displayed, modifier)
}

@Composable
internal fun InboxTimestamp(timestamp: Long, companyZone: String?, modifier: Modifier = Modifier, languageTag: String = AppLanguageRuntime.currentTag()) {
    val value = inboxTimestamp(timestamp, companyZone, languageTag)
        ?: stringResource(R.string.inline_not_provided_d03268a3)
    Text(value, modifier = modifier, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
}
