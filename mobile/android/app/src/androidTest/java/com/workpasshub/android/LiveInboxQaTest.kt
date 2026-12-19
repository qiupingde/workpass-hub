package com.workpasshub.android

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.test.ext.junit.runners.AndroidJUnit4
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.time.LocalDate
import java.util.UUID

@RunWith(AndroidJUnit4::class)
class LiveInboxQaTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    @Test fun unreadReadNavigationAndForemanDeclineRemainSeparateActions() {
        val ui=QaUi(compose); assumeTrue(ui.args.getString("allowWrites")=="true")
        ui.login()
        val reason="QA inbox source ${System.currentTimeMillis()}"
        val date=LocalDate.parse(ui.arg("leaveDate")).plusDays(4).toString()
        val leaveId=runBlocking { ui.api().leaveCommand(ui.arg("companyId"),"submit",buildJsonObject {
            put("leaveType","other");put("startOn",date);put("endOn",date);put("reason",reason);put("idempotencyKey",UUID.randomUUID().toString())
        }).jsonObject.getValue("id").jsonPrimitive.content }
        ui.logout();ui.login("foreman");ui.inbox()
        fun notice()=runBlocking { ui.api().inbox(ui.arg("companyId")).items.single { it.sourceId==leaveId } }
        val pending=notice();assertNull(pending.readAt)
        val before=runBlocking { ui.api().inbox(ui.arg("companyId")).unread }
        compose.onNode(hasText(ui.text(R.string.inbox_mark_read)) and hasAnyAncestor(hasTestTag("inbox-${pending.id}"))).performScrollTo().performClick();ui.idle()
        assertNotNull(notice().readAt);assertEquals(before-1,runBlocking{ui.api().inbox(ui.arg("companyId")).unread})
        assertEquals("pending",runBlocking {ui.api().leaves(ui.arg("companyId"),"review").items.single{it.id==leaveId}.status})
        ui.screenshot("inbox-read-without-approval")
        compose.onNode(hasText(ui.text(R.string.leave_open)) and hasAnyAncestor(hasTestTag("inbox-${pending.id}"))).performScrollTo().performClick();ui.idle()
        compose.onNodeWithText(reason).assertExists()
        compose.onNodeWithTag("leave-reject-$leaveId").performScrollTo().performClick()
        ui.node(R.string.leave_review_reason).performTextReplacement("QA supervisor decline after source review")
        ui.node(R.string.confirm).performClick();ui.idle();ui.screenshot("foreman-declined-leave")
        ui.logout();ui.login();ui.inbox()
        val result=notice();assertNull(result.readAt)
        compose.onNode(hasText(ui.text(R.string.leave_open)) and hasAnyAncestor(hasTestTag("inbox-${result.id}"))).performScrollTo().performClick();ui.idle()
        compose.onNodeWithText(reason).assertExists()
        compose.onNodeWithTag("leave-approve-$leaveId").assertDoesNotExist()
        assertEquals("rejected",runBlocking {ui.api().leaves(ui.arg("companyId"),"mine").items.single{it.id==leaveId}.status})
        ui.screenshot("employee-notification-source");ui.logout()
    }
}
