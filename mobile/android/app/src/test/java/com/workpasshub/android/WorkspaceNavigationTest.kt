package com.workpasshub.android

import com.workpasshub.android.data.Bootstrap
import com.workpasshub.android.data.Capabilities
import com.workpasshub.android.data.Company
import com.workpasshub.android.data.User
import com.workpasshub.android.data.payroll.PayrollSessionIdentity
import com.workpasshub.android.data.Membership
import com.workpasshub.android.ui.Destination
import com.workpasshub.android.ui.leaveInboxScope
import com.workpasshub.android.ui.workspaceDestinations
import org.junit.Assert.*
import org.junit.Test

class WorkspaceNavigationTest {
    @Test fun roleNameDoesNotRestoreRemovedCapabilities() {
        listOf("admin", "hr", "finance", "foreman", "employee").forEach { role ->
            val boot = Bootstrap(membership = Membership(role = role), capabilities = Capabilities())
            assertEquals(listOf(Destination.HOME, Destination.PROFILE), workspaceDestinations(boot, false))
        }
    }

    @Test fun authorizedCapabilitiesExposeTheSameNavigationForEveryRole() {
        val capabilities = Capabilities(canReadTime = true, canReadPeople = true, canReadPayroll = true)
        val expected = listOf(Destination.HOME, Destination.TIME, Destination.PEOPLE, Destination.LEAVE, Destination.PROFILE)
        listOf("hr", "finance", "employee").forEach { role ->
            assertEquals(expected, workspaceDestinations(Bootstrap(membership = Membership(role = role), permissions = listOf("person.read"), capabilities = capabilities), true))
        }
    }

    @Test fun employeeSelfReadDoesNotBecomeATeamDirectoryAndPrimaryBarStaysReadable() {
        val boot = Bootstrap(membership = Membership(role = "employee", personId = "own"), permissions = listOf("self.read"),
            capabilities = Capabilities(canReadTime = true, canReadPeople = true, canReadOwnPayroll = true, canReadPayroll = true))
        val destinations = workspaceDestinations(boot, false)
        assertEquals(listOf(Destination.HOME, Destination.TIME, Destination.LEAVE, Destination.PAYROLL, Destination.PROFILE), destinations)
        assertFalse(Destination.PEOPLE in destinations)
    }

    @Test fun disablingOwnPayslipKeepsAttendanceAndChangesPayrollSessionIdentity() {
        val original = Bootstrap(
            user = User(id = "synthetic"), company = Company(id = "company", name = "Synthetic"),
            membership = Membership(id = "member", role = "employee", personId = "person"),
            permissions = listOf("self.read", "self.clock"),
            capabilities = Capabilities(canReadTime = true, canReadOwnPayroll = true, canReadPayroll = true),
        )
        val disabled = original.copy(capabilities = original.capabilities.copy(canReadOwnPayroll = false, canReadPayroll = false))
        val visible = workspaceDestinations(disabled, false)
        assertTrue(Destination.TIME in visible)
        assertFalse(Destination.PAYROLL in visible)
        val before = PayrollSessionIdentity.from("https://example.invalid", original)!!
        val after = PayrollSessionIdentity.from("https://example.invalid", disabled)!!
        assertNotEquals(before, after)
        assertNotEquals(before.scope, after.scope)
    }

    @Test fun freshLeaveDenialOverridesPreviouslyAuthorizedPage() {
        assertNull(leaveInboxScope("pending", false, true, false))
        assertNull(leaveInboxScope("pending", false, true, true))
    }

    @Test fun leaveNotificationUsesAuthorizedResponseWithoutRoleGuesses() {
        assertEquals("review", leaveInboxScope("pending", null, true, false))
        assertNull(leaveInboxScope("approved", true, false, false))
        assertEquals("mine", leaveInboxScope("approved", true, false, true))
        assertEquals("review", leaveInboxScope("pending", null, false, false))
        assertNull(leaveInboxScope("unknown", true, true, true))
    }
}
