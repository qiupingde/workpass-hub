package com.workpasshub.android.ui

import com.workpasshub.android.i18n.AppLanguageRuntime
import com.workpasshub.android.ui.payroll.PayrollDateDisplay

/** Calendar dates are displayed without time-zone conversion; API values remain unchanged. */
internal fun leaveDate(value: String, language: String = AppLanguageRuntime.currentTag()): String =
    PayrollDateDisplay.date(value, language) ?: value

internal fun leaveDateRange(start: String, end: String, language: String = AppLanguageRuntime.currentTag()): String =
    PayrollDateDisplay.period(start, end, fullMonthAsMonth = false, languageTag = language)
        ?: "${leaveDate(start, language)} → ${leaveDate(end, language)}"
