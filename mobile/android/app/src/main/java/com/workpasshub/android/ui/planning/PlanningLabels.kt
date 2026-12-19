package com.workpasshub.android.ui.planning

import com.workpasshub.android.R
import com.workpasshub.android.i18n.inlineText


fun planningMinutes(value: Int?) = value?.let { "$it " + inlineText(R.string.inline_min_c9826745) } ?: inlineText(R.string.inline_unknown_d748bba5)
fun planningLabel(code: String): String = when(code) {
    "known" -> inlineText(R.string.inline_known_37bbddc7)
    "unknown" -> inlineText(R.string.inline_unknown_d748bba5)
    "source_conflict" -> inlineText(R.string.inline_schedule_sources_conflict_planned_minutes_9ef157ad)
    "overlapping_roster_duties" -> inlineText(R.string.inline_published_duties_overlap_across_dates_plan_8124adc9)
    "unknown_context" -> inlineText(R.string.inline_required_schedule_context_is_incomplete_053647ca)
    "leave_source_incomplete" -> inlineText(R.string.inline_required_approved_leave_intervals_are_inco_baab3110)
    "outside_scope", "unavailable" -> inlineText(R.string.inline_this_complete_period_or_record_is_unavaila_e7f300b6)
    "unsupported" -> inlineText(R.string.inline_this_server_does_not_support_plan_forecast_a4daa3b2)
    "not_configured" -> inlineText(R.string.inline_no_actual_work_limit_policy_configured_no_e95c6272)
    "withheld" -> inlineText(R.string.inline_actual_usage_is_withheld_because_the_compl_2a6bf398)
    "available" -> inlineText(R.string.inline_actual_canonical_time_reference_383d9c6c)
    "network_error" -> inlineText(R.string.inline_connection_failed_refresh_after_the_connec_455f4afd)
    "invalid_range" -> inlineText(R.string.inline_enter_a_valid_date_range_of_at_most_31_day_870b4a1f)
    "invalid_response" -> inlineText(R.string.inline_the_server_response_is_incomplete_or_does_1cbc6458)
    "day" -> inlineText(R.string.inline_day_c3e8a5a0)
    "week" -> inlineText(R.string.inline_week_aba60cef)
    "month" -> inlineText(R.string.inline_month_846566a7)
    "work_minutes" -> inlineText(R.string.inline_work_minutes_d8070d15)
    "overtime_minutes" -> inlineText(R.string.inline_overtime_minutes_93129af4)
    "save" -> inlineText(R.string.inline_save_ec8e6d58)
    "submit" -> inlineText(R.string.inline_submit_88fb3378)
    "approve" -> inlineText(R.string.inline_approve_8d032fbb)
    "draft" -> inlineText(R.string.inline_draft_ce895273)
    "submitted" -> inlineText(R.string.inline_submitted_9a70a596)
    "approved" -> inlineText(R.string.inline_approved_bf557255)
    "active" -> inlineText(R.string.inline_active_9eb3af15)
    "replaced" -> inlineText(R.string.inline_replaced_54a8f0af)
    "withdrawn" -> inlineText(R.string.inline_withdrawn_d037edd5)
    "fixed" -> inlineText(R.string.inline_preserved_existing_schedule_d08e1bcb)
    "proposed" -> inlineText(R.string.inline_published_generated_choice_3614a8ff)
    else -> inlineText(R.string.inline_unable_to_confirm_this_information_refresh_b0593067)
}
