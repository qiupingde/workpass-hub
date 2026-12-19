package com.workpasshub.android.ui.timebatch

import com.workpasshub.android.R
import com.workpasshub.android.i18n.inlineText


internal fun batchLabel(code:String):String=when(code){
    "draft"->inlineText(R.string.inline_input_draft_20d8a71a)
    "ready"->inlineText(R.string.inline_preview_complete_2d5c702d)
    "partial"->inlineText(R.string.inline_partially_completed_eb28c13c)
    "completed"->inlineText(R.string.inline_batch_completed_ad9cdf34)
    "cancelled"->inlineText(R.string.inline_remaining_work_cancelled_ef24feaf)
    "input"->inlineText(R.string.inline_input_only_no_timesheet_created_9a8929d4)
    "saved"->inlineText(R.string.inline_timesheet_drafts_created_c30b3f21)
    "submitted"->inlineText(R.string.inline_submitted_awaiting_normal_review_d576ca70)
    "mixed"->inlineText(R.string.inline_mixed_target_states_refresh_to_review_fecacce5)
    "excluded"->inlineText(R.string.inline_excluded_5fdbef1b)
    "unavailable"->inlineText(R.string.inline_outside_current_access_scope_71f68ecc)
    "committed"->inlineText(R.string.inline_unit_committed_4f32a90e)
    "replayed"->inlineText(R.string.inline_original_result_recovered_03709407)
    "blocked"->inlineText(R.string.inline_unit_blocked_no_targets_changed_9538219f)
    "save"->inlineText(R.string.inline_create_timesheet_drafts_b056ae50)
    "submit"->inlineText(R.string.inline_submit_saved_timesheets_9f3ad10d)
    "refresh"->inlineText(R.string.inline_refresh_target_versions_e6662990)
    "batch_unknown_outcome","batch_network_unknown"->inlineText(R.string.inline_the_previous_request_result_is_not_confirm_67cafb0b)
    "batch_recovery_unreadable"->inlineText(R.string.inline_the_encrypted_recovery_request_cannot_be_r_78899e3e)
    "batch_invalid_minutes"->inlineText(R.string.inline_enter_every_required_minute_value_explicit_3176398d)
    "batch_time_pair"->inlineText(R.string.inline_enter_both_times_or_leave_both_empty_end_m_aed928a4)
    "batch_time_balance"->inlineText(R.string.inline_use_a_single_natural_day_normal_overtime_m_cf5b3379)
    "batch_selection_required"->inlineText(R.string.inline_select_at_least_one_authorized_person_with_9652d33c)
    "batch_no_permission"->inlineText(R.string.inline_current_permission_does_not_allow_batch_ti_fdf9b697)
    "batch_preview_unavailable","batch_preview_incomplete"->inlineText(R.string.inline_whole_batch_preview_is_not_complete_refres_4afc7a87)
    else->code
}
