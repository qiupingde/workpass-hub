package com.workpasshub.android.ui

import com.workpasshub.android.R

/** Match only known server text; preserve unrecognized errors. */
internal fun leaveEligibilityLabelId(value: String, code: String? = null): Int? = when (code) {
    "insufficient_balance" -> R.string.leave_blocker_insufficient_balance
    "insufficient_year_balance" -> R.string.leave_blocker_insufficient_year_balance
    "workflow_not_published" -> R.string.leave_blocker_workflow_not_published
    "not_in_scope" -> R.string.leave_eligibility_scope
    "employment_required" -> R.string.leave_eligibility_employment
    "waiting_period" -> R.string.leave_eligibility_waiting
    else -> when (value) {
    "Insufficient leave balance." -> R.string.leave_blocker_insufficient_balance
    "Insufficient leave balance for a required year." -> R.string.leave_blocker_insufficient_year_balance
    "Publish an approval workflow before submitting policy-based leave." -> R.string.leave_blocker_workflow_not_published
    "This leave policy does not apply to you." -> R.string.leave_eligibility_scope
    "Confirmed employment must cover the requested leave dates." -> R.string.leave_eligibility_employment
    "The policy waiting period has not been completed for these dates." -> R.string.leave_eligibility_waiting
        else -> null
    }
}
