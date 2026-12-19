package com.workpasshub.android

import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.workpasshub.android.data.Bootstrap
import com.workpasshub.android.data.Capabilities
import com.workpasshub.android.data.Membership
import com.workpasshub.android.ui.Destination
import com.workpasshub.android.ui.WorkPassTheme
import com.workpasshub.android.ui.WorkspaceBottomNavigation
import com.workpasshub.android.ui.workspaceDestinations
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** Synthetic capabilities only; no network, employee data or saved settings. */
@RunWith(AndroidJUnit4::class)
class PayslipAccessNavigationTest {
    @get:Rule val compose = createComposeRule()

    @Test fun disabledPayslipHidesNavigationAndKeepsAttendanceUsable() {
        val boot = mutableStateOf(Bootstrap(
            membership = Membership(id = "synthetic", role = "employee", personId = "person"),
            permissions = listOf("self.read", "self.clock"),
            capabilities = Capabilities(canReadTime = true, canReadPayroll = true, canReadOwnPayroll = true),
        ))
        val selected = mutableStateOf(Destination.HOME)
        compose.setContent {
            WorkPassTheme {
                WorkspaceBottomNavigation(workspaceDestinations(boot.value, false), selected.value, false, { selected.value = it })
            }
        }
        compose.onNodeWithTag("nav-payroll").assertIsDisplayed()
        compose.runOnIdle { boot.value = boot.value.copy(capabilities = boot.value.capabilities.copy(canReadPayroll = false, canReadOwnPayroll = false)) }
        compose.onNodeWithTag("nav-payroll").assertDoesNotExist()
        compose.onNodeWithTag("nav-time").assertIsDisplayed().performClick()
        compose.runOnIdle { assertEquals(Destination.TIME, selected.value) }
        compose.runOnIdle { boot.value = boot.value.copy(capabilities = boot.value.capabilities.copy(canReadPayroll = true, canReadOwnPayroll = true)) }
        compose.onNodeWithTag("nav-payroll").assertIsDisplayed()
    }
}
