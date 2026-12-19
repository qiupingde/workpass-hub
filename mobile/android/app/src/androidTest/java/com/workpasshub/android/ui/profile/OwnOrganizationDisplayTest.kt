package com.workpasshub.android.ui.profile

import androidx.compose.material3.MaterialTheme
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.workpasshub.android.data.profile.OwnOrganization
import com.workpasshub.android.data.profile.OwnOrganizationUnit
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class OwnOrganizationDisplayTest {
    @get:Rule val compose = createComposeRule()
    @Test fun inactiveAndUnassignedValuesAreExplicit() {
        val data = OwnOrganization("company", "person", department = null,
            position = OwnOrganizationUnit("Technician", active = false),
            groups = listOf(OwnOrganizationUnit("Crew", active = false)))
        compose.setContent { MaterialTheme { OwnOrganizationDetails(data, "en") } }
        compose.onNodeWithText("Not assigned").assertExists()
        compose.onNodeWithText("Technician · Inactive").assertExists()
        compose.onNodeWithText("Crew (Inactive)").assertExists()
    }
    @Test fun emptyOrganizationDoesNotInventAnAssignment() {
        compose.setContent { MaterialTheme { OwnOrganizationDetails(OwnOrganization("company", "person"), "en") } }
        compose.onAllNodesWithText("Not assigned").assertCountEquals(3)
    }
}
