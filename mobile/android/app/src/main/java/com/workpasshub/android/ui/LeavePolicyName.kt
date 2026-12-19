package com.workpasshub.android.ui

import com.workpasshub.android.data.LeaveRequest
import com.workpasshub.android.i18n.AppLanguageRuntime
import com.workpasshub.android.i18n.configuredText

/** The request carries the names captured with that request, not the current policy version. */
internal fun LeaveRequest.displayPolicyName(languageTag: String = AppLanguageRuntime.currentTag()): String? =
    policyName?.let { configuredText(it, policyNameTranslations, languageTag) }
