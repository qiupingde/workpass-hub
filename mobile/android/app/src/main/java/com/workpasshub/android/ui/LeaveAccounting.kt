package com.workpasshub.android.ui

import com.workpasshub.android.R

/** Unlimited leave still tracks pending and approved minutes, without reserving quota. */
internal fun leaveUsageNoteId(quotaMode: String?): Int =
    if (quotaMode == "unlimited") R.string.leave_unlimited_usage_note else R.string.leave_preview_note

internal fun leavePendingLabelId(quotaMode: String?): Int =
    if (quotaMode == "unlimited") R.string.leave_unlimited_pending else R.string.leave_balance_reserved

internal fun leaveLimitedQuotaNoteId(hasUnlimited: Boolean): Int =
    if (hasUnlimited) R.string.leave_limited_quota_note else R.string.leave_balance_note

internal fun unlimitedRevocationNoteId(status: String): Int = when (status) {
    "pending" -> R.string.leave_unlimited_revocation_pending
    "approved" -> R.string.leave_unlimited_revocation_approved
    else -> R.string.leave_unlimited_revocation_stopped
}
