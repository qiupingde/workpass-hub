package com.workpasshub.android.ui

import com.workpasshub.android.R
import com.workpasshub.android.data.ApiException
import com.workpasshub.android.i18n.inlineText

import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter

internal fun attendanceError(value: String): String = if (Regex("^[a-zA-Z0-9_]+$").matches(value)) attendanceLabel(value) else value.take(ApiException.MESSAGE_LIMIT)
internal fun attendanceLocationDispositionResource(code: String): Int? = when (code) {
    "ok" -> R.string.attendance_location_no_review_flag
    "warning" -> R.string.attendance_location_warning
    else -> null
}
internal fun attendanceLivenessResource(status: String?): Int = when (status) {
    "passed" -> R.string.attendance_liveness_passed
    "failed" -> R.string.attendance_liveness_failed
    "unavailable" -> R.string.attendance_liveness_unavailable
    "not_requested" -> R.string.attendance_liveness_not_requested
    "not_configured" -> R.string.attendance_liveness_not_configured
    else -> R.string.attendance_liveness_unknown
}
internal fun attendanceLabel(code: String): String = when (code) {
    "clock_in" -> inlineText(R.string.inline_clock_in_3061326d)
    "clock_out" -> inlineText(R.string.inline_clock_out_d2f6625c)
    "break_start" -> inlineText(R.string.inline_start_break_fc56856c)
    "break_end" -> inlineText(R.string.inline_end_break_f56ace3c)
    "live_manual" -> inlineText(R.string.inline_online_manual_evidence_b5e76e6c)
    "offline_manual" -> inlineText(R.string.inline_offline_manual_evidence_b20d817f)
    "face_verified" -> inlineText(R.string.inline_server_face_verification_9840951c)
    "legacy_face", "legacy_server" -> inlineText(R.string.inline_historical_face_record_dd7a546e)
    "approved_correction" -> inlineText(R.string.inline_approved_correction_f47403dd)
    "server" -> inlineText(R.string.inline_server_received_time_83c8efe6)
    "reported_device" -> inlineText(R.string.inline_reported_device_time_d7539574)
    "accepted" -> inlineText(R.string.inline_evidence_accepted_not_approved_payable_tim_16109f72)
    "review_required", "manual_review_required", "location_review_required", "pending_clock_in_review" -> inlineText(R.string.inline_manual_review_required_920c614a)
    "rejected" -> inlineText(R.string.inline_rejected_056421e6)
    "not_received" -> inlineText(R.string.inline_not_received_by_server_83ccec05)
    "PENDING" -> inlineText(R.string.inline_saved_on_device_awaiting_sync_d9795390)
    "SENDING" -> inlineText(R.string.inline_sending_no_server_receipt_yet_1208db22)
    "RECEIVED" -> inlineText(R.string.inline_server_receipt_saved_06426adf)
    "AUTH_REQUIRED", "session_expired" -> inlineText(R.string.inline_sign_in_again_to_the_same_account_b8193df4)
    "BLOCKED" -> inlineText(R.string.inline_upload_blocked_contact_hr_8f5de321)
    "denied" -> inlineText(R.string.inline_location_permission_denied_64e64b10)
    "unavailable", "not_requested" -> inlineText(R.string.inline_location_unavailable_a99359fa)
    "available" -> inlineText(R.string.inline_location_collected_2fb1c275)
    "within" -> inlineText(R.string.inline_within_configured_boundary_5d0afeb6)
    "outside" -> inlineText(R.string.inline_outside_configured_boundary_c48cba58)
    "boundary_uncertain" -> inlineText(R.string.inline_boundary_uncertain_at_this_accuracy_aad84ff6)
    "unknown" -> inlineText(R.string.inline_unknown_d748bba5)
    "required" -> inlineText(R.string.inline_required_location_policy_8262f157)
    "advisory" -> inlineText(R.string.inline_advisory_location_policy_ee3f9275)
    "open", "working" -> inlineText(R.string.inline_working_open_session_6adbcaa6)
    "on_break" -> inlineText(R.string.inline_on_break_a4164c35)
    "outside_scope" -> inlineText(R.string.inline_outside_your_authorized_scope_f573fc75)
    "unobserved" -> inlineText(R.string.inline_no_observations_not_confirmed_absence_67a41b11)
    "placeholder" -> inlineText(R.string.inline_pending_date_placeholder_abff5865)
    "ready" -> inlineText(R.string.inline_ready_for_calculation_c96a708d)
    "confirmed_not_worked" -> inlineText(R.string.inline_confirmed_not_worked_d5d6234b)
    "pending" -> inlineText(R.string.inline_pending_review_98513658)
    "approved" -> inlineText(R.string.inline_approved_bf557255)
    "cancelled" -> inlineText(R.string.inline_cancelled_704523f0)
    "identity_changed" -> inlineText(R.string.inline_employee_binding_or_authorization_changed_d8afbc1f)
    "source_changed" -> inlineText(R.string.inline_source_or_policy_changed_refresh_and_evalu_25c496f8)
    "payload_conflict" -> inlineText(R.string.inline_event_id_has_different_evidence_55f0a42a)
    "future_capture", "capture_in_future", "clock_discontinuity" -> inlineText(R.string.inline_device_time_needs_review_b9d255a0)
    "offline_too_old", "capture_too_old" -> inlineText(R.string.inline_outside_automatic_offline_acceptance_windo_6bedd9fe)
    "stale_live_capture" -> inlineText(R.string.inline_this_online_capture_arrived_late_manual_re_19f56ed3)
    "clock_changed", "clock_version_changed", "clock_reference_required", "session_identity_mismatch", "session_closed", "open_clock_exists" -> inlineText(R.string.inline_clock_session_changed_refresh_and_contact_7720bf6f)
    "site_mismatch", "unassigned_date", "assignment_missing" -> inlineText(R.string.inline_site_or_assignment_does_not_match_1511f444)
    "overlapping_session", "session_overlap" -> inlineText(R.string.inline_overlapping_work_sessions_a69176e6)
    "identity_or_scope_changed" -> inlineText(R.string.inline_identity_or_scope_changed_original_evidenc_12b86ee4)
    "event_key_or_version_conflict" -> inlineText(R.string.inline_event_id_or_version_conflicts_contact_hr_e8d9c13b)
    "pairing_anomaly", "missing_in", "missing_out", "missing_break_end", "missing_break_start" -> inlineText(R.string.inline_events_cannot_form_a_complete_work_break_i_e0d30bd7)
    "employee_inactive", "site_inactive" -> inlineText(R.string.inline_employee_or_site_is_inactive_3cdfdc66)
    "fence_not_configured" -> inlineText(R.string.inline_no_published_boundary_is_configured_30d1dd9e)
    "fence_version_mismatch" -> inlineText(R.string.inline_boundary_version_changed_6c544c96)
    "location_denied" -> inlineText(R.string.inline_location_permission_was_denied_b666a7f9)
    "location_unavailable", "location_not_requested", "location_coordinates_missing" -> inlineText(R.string.inline_location_evidence_is_missing_b2248dc4)
    "location_accuracy_missing", "location_low_accuracy" -> inlineText(R.string.inline_location_accuracy_is_missing_or_insufficie_88f47250)
    "location_time_missing", "location_stale", "location_from_future" -> inlineText(R.string.inline_location_fix_time_needs_review_214910ff)
    "location_mock_reported" -> inlineText(R.string.inline_android_reported_a_mock_location_b7b236fa)
    "location_outside" -> inlineText(R.string.inline_location_is_outside_the_configured_boundar_22a5a799)
    "location_boundary_uncertain" -> inlineText(R.string.inline_accuracy_radius_overlaps_the_boundary_29dc0a4c)
    "capture_offline" -> inlineText(R.string.inline_captured_offline_device_time_is_reported_e_fdd8ba2d)
    "face_review_required" -> inlineText(R.string.attendance_face_review_policy_applied)
    "approved_manual_correction" -> inlineText(R.string.inline_effective_value_was_approved_through_corre_0028129f)
    "upload_not_committed" -> inlineText(R.string.inline_not_stored_by_server_keep_the_original_and_a11e6d9c)
    "absence_candidate" -> inlineText(R.string.inline_possible_absence_review_required_0dbc7290)
    "short_work" -> inlineText(R.string.inline_short_work_duration_1ddaffc3)
    "late" -> inlineText(R.string.inline_late_arrival_20090ef2)
    "early" -> inlineText(R.string.inline_early_departure_6c18e672)
    "add_event" -> inlineText(R.string.inline_add_missing_event_397afed9)
    "replace_event" -> inlineText(R.string.inline_correct_effective_event_c339185e)
    "exclude_event" -> inlineText(R.string.inline_exclude_from_effective_evidence_cf886ae6)
    "accept_evidence" -> inlineText(R.string.inline_request_acceptance_of_evidence_1a31f159)
    "confirm_not_worked" -> inlineText(R.string.inline_confirm_not_worked_d2a42d5f)
    "attendance_saved_on_device" -> inlineText(R.string.inline_saved_on_this_device_see_the_receipt_for_t_87cf220d)
    "attendance_drafts_created" -> inlineText(R.string.inline_draft_timesheets_created_submission_and_ap_7b6aefba)
    "attendance_queue_unreadable" -> inlineText(R.string.inline_the_encrypted_queue_cannot_be_read_evidenc_b8bcb5f3)
    "attendance_invalid_correction", "attendance_time_ambiguous" -> inlineText(R.string.inline_check_the_date_time_site_and_session_ambig_3cff9238)
    "attendance_reason_required" -> inlineText(R.string.inline_a_reason_and_at_least_one_operation_are_re_d93c32e5)
    "attendance_attachment_invalid" -> inlineText(R.string.inline_choose_a_png_jpeg_or_pdf_up_to_3_mib_a8388f2a)
    "request_failed" -> inlineText(R.string.inline_the_service_could_not_be_reached_local_evi_7ede3c75)
    else -> inlineText(R.string.inline_review_required_10f0de70)
}
internal fun attendanceTime(epoch: Long?, zone: String): String = epoch?.let { runCatching { Instant.ofEpochMilli(it).atZone(ZoneId.of(zone)).format(DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss xxx")) }.getOrDefault("—") } ?: "—"
