package com.workpasshub.android.ui.entitlement

import com.workpasshub.android.R
import com.workpasshub.android.i18n.inlineText

import com.workpasshub.android.data.entitlement.*
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter

/** Only structured entitlement codes are localized here; other blockers are server-localized display text. */
fun entitlementBlocker(value: String): String = if (value.startsWith("entitlement_")) entitlementLabel(value) else value
fun entitlementAmount(ticks: Long, unit: String, scale: Int): String {
    if (!entitlementScale(unit, scale)) return inlineText(R.string.inline_quantity_unavailable_e38bedef)
    return entitlementNumber(ticks, scale) + if (unit == "day") inlineText(R.string.inline_days_96db657a) else inlineText(R.string.inline_minutes_9c197063)
}
fun entitlementTime(value: Long?, timezone: String): String = value?.takeIf { it > 0 }?.let {
    runCatching { DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm").withZone(ZoneId.of(timezone)).format(Instant.ofEpochMilli(it)) }.getOrNull()
} ?: inlineText(R.string.inline_not_provided_d03268a3)
fun entitlementLabel(code: String): String = when (code) {
    "active" -> inlineText(R.string.inline_active_lot_6de42228)
    "reversed" -> inlineText(R.string.inline_reversed_lot_85bfb86f)
    "pending" -> inlineText(R.string.inline_pending_2106ee54)
    "approved" -> inlineText(R.string.inline_approved_bf557255)
    "rejected" -> inlineText(R.string.inline_rejected_12ec118f)
    "cancelled" -> inlineText(R.string.inline_withdrawn_cancelled_7f915c56)
    "open" -> inlineText(R.string.inline_not_settled_1c13d161)
    "settled" -> inlineText(R.string.inline_settled_bf4fec27)
    "legacy_balance" -> inlineText(R.string.inline_original_minute_balance_be01a3d8)
    "original_lots" -> inlineText(R.string.inline_original_lots_and_validity_c167d6d8)
    "closed_legacy_account" -> inlineText(R.string.inline_transferred_account_original_transfer_vali_7db801cb)
    "none" -> inlineText(R.string.inline_no_funded_refund_3f128c5c)
    "grant", "manual_grant", "manual_confirmation" -> inlineText(R.string.inline_credit_posted_6b59a462)
    "public_holiday" -> inlineText(R.string.inline_public_holiday_credit_200800be)
    "approved_ph_work" -> inlineText(R.string.inline_credit_from_approved_public_holiday_work_0a2750da)
    "accrual", "automatic", "automatic_grant", "automatic_period" -> inlineText(R.string.inline_accrual_posted_52aca018)
    "cycle_settled" -> inlineText(R.string.inline_annual_cycle_settled_0cf21669)
    "legacy_transfer" -> inlineText(R.string.inline_original_balance_transferred_in_ba12634e)
    "legacy_close", "legacy_closed" -> inlineText(R.string.inline_original_balance_account_closed_da08f44a)
    "reserve" -> inlineText(R.string.inline_reserved_for_leave_d54c71da)
    "use", "consume" -> inlineText(R.string.inline_used_for_approved_leave_dfef765f)
    "release", "release_reserved" -> inlineText(R.string.inline_reservation_released_f02a1040)
    "refund", "legacy_refund", "reverse_used" -> inlineText(R.string.inline_approved_leave_refund_e46b73a3)
    "expire", "expiry" -> inlineText(R.string.inline_expired_c01fb466)
    "carry_in", "transfer_in" -> inlineText(R.string.inline_transfer_in_dbd0e20a)
    "carry_out", "transfer_out" -> inlineText(R.string.inline_transfer_out_fb4d7da9)
    "reverse", "revoke" -> inlineText(R.string.inline_credit_reversed_51435daa)
    "unavailable" -> inlineText(R.string.inline_this_record_is_unavailable_under_your_curr_c01e8b1b)
    "unsupported" -> inlineText(R.string.inline_this_service_does_not_yet_provide_entitlem_18122221)
    "network_error" -> inlineText(R.string.inline_unable_to_load_the_current_record_reconnec_288c1981)
    "invalid_response" -> inlineText(R.string.inline_the_service_response_cannot_be_safely_disp_bf628dd0)
    "leave_format_unsupported" -> inlineText(R.string.leave_format_unsupported)
    "entitlement_unknown_outcome" -> inlineText(R.string.inline_the_outcome_is_unknown_recover_the_origina_2b7d5d81)
    "entitlement_recovery_unreadable" -> inlineText(R.string.inline_the_saved_request_cannot_be_read_contact_h_45ea8a56)
    "source_changed", "leave_preview_stale", "entitlement_preview_stale" -> inlineText(R.string.inline_the_source_or_balance_changed_refresh_and_fa5bd4a5)
    "entitlement_invalid_input" -> inlineText(R.string.inline_the_requested_entitlement_dates_or_quantit_7b047e44)
    "entitlement_unit_mismatch" -> inlineText(R.string.inline_the_leave_unit_is_incompatible_with_this_e_16008e83)
    "entitlement_capacity" -> inlineText(R.string.inline_this_operation_exceeds_the_supported_proce_03f44d79)
    "entitlement_insufficient" -> inlineText(R.string.inline_there_is_insufficient_eligible_entitlement_87127f98)
    "entitlement_cycle_required" -> inlineText(R.string.inline_the_annual_entitlement_cycle_must_be_settl_300adfab)
    "entitlement_cycle_settled" -> inlineText(R.string.inline_the_annual_cycle_is_already_settled_refres_d452967f)
    "entitlement_ph_source_unavailable" -> inlineText(R.string.inline_the_public_holiday_work_source_is_currentl_a7863152)
    "committed" -> inlineText(R.string.inline_the_service_recorded_this_action_read_the_be89c969)
    "request_failed" -> inlineText(R.string.inline_the_action_could_not_be_completed_refresh_224813d5)
    else -> inlineText(R.string.inline_an_entitlement_condition_needs_attention_r_40c9da3c)
}
