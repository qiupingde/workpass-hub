package com.workpasshub.android.ui

import androidx.compose.material3.MaterialTheme
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.workpasshub.android.data.LeaveApprovalStage
import com.workpasshub.android.data.LeaveApprover
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class LeaveApproverStatusTest {
    @get:Rule val compose = createComposeRule()

    @Test fun pendingReviewerNeedsNoActionOnlyWhenStageHasEnded() {
        val stages = listOf("completed", "stopped", "current", "waiting").mapIndexed { i, status ->
            LeaveApprovalStage(i + 1, "Synthetic stage ${i + 1}", "any", listOf(LeaveApprover("user-$i", "Synthetic reviewer $i", "pending")), status)
        }
        compose.setContent { MaterialTheme { LeaveStages(stages, "Asia/Singapore") } }
        compose.onAllNodesWithText("No further action").assertCountEquals(2)
        compose.onAllNodesWithText("Pending").assertCountEquals(2)
    }
}
