package com.workpasshub.android.ui.entitlement

import com.workpasshub.android.i18n.AppLanguageRuntime
import com.workpasshub.android.ui.payroll.PayrollDateDisplay

/** Display-only; source dates remain unchanged for API requests and decisions. */
internal fun revocationDateRange(start: String, end: String, language: String = AppLanguageRuntime.currentTag()): String =
    PayrollDateDisplay.period(start, end, fullMonthAsMonth = false, languageTag = language)
        ?: "${PayrollDateDisplay.date(start, language) ?: start} → ${PayrollDateDisplay.date(end, language) ?: end}"
