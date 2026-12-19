package com.workpasshub.android.ui

import com.workpasshub.android.data.Bootstrap

/** Role is a display identity. Capabilities and explicit team permission determine navigation. */
internal fun workspaceDestinations(boot: Bootstrap, canReviewLeave: Boolean): List<Destination> = buildList {
    add(Destination.HOME)
    if (boot.capabilities.canReadTime) add(Destination.TIME)
    // Self-read may expose one's own person DTO; a team directory needs person.read.
    if (boot.capabilities.canReadPeople && "person.read" in boot.permissions) add(Destination.PEOPLE)
    if (boot.membership?.personId != null || canReviewLeave) add(Destination.LEAVE)
    if (boot.capabilities.canReadPayroll) add(Destination.PAYROLL)
    add(Destination.PROFILE)
}.let { destinations ->
    // Finance remains reachable through the existing home quick action. Keep a readable five-item bar.
    if (destinations.size > 5) destinations - Destination.PAYROLL else destinations
}

/** An explicit denial overrides cached state. When unknown, the exact-ID API rechecks authorization. */
@Suppress("UNUSED_PARAMETER")
internal fun leaveInboxScope(status: String?, canReview: Boolean?, pageCanReview: Boolean, linked: Boolean): String? {
    return when {
        status == "pending" && canReview != false -> "review"
        status in listOf("approved", "rejected", "cancelled") && linked -> "mine"
        else -> null
    }
}
