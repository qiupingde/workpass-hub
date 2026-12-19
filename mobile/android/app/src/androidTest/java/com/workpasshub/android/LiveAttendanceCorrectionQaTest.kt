package com.workpasshub.android

import com.workpasshub.android.i18n.inlineText

import android.content.ContentValues
import android.graphics.Bitmap
import android.graphics.Color
import android.os.Environment
import android.provider.MediaStore
import android.view.accessibility.AccessibilityNodeInfo
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.workpasshub.android.data.*
import com.workpasshub.android.data.attendance.*
import com.workpasshub.android.ui.*
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** Real isolated company, native form + document picker + different-account review, no real personnel. */
@RunWith(AndroidJUnit4::class)
class LiveAttendanceCorrectionQaTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private val qa by lazy { QaUi(compose) }
    private val model by lazy { compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] } }
    private val controller get() = model.attendanceController
    private fun tag(name: String) = compose.onNodeWithTag(name)
    private fun scroll(list: String, target: String) { tag(list).performScrollToNode(hasTestTag(target)) }
    private fun idle() { compose.waitUntil(90000) { controller.state.value?.loading != true && !model.state.value.loading && !model.state.value.busy }; assertNull(model.state.value.error); assertNull(controller.state.value?.error) }
    private fun open() { val label = inlineText(R.string.inline_attendance_clock_break_corrections_95be0442); tag("home-list").performScrollToNode(hasText(label)); compose.onNodeWithText(label).performClick(); idle() }
    private fun day(date: String) { tag("attendance-tab-days").performClick(); idle(); scroll("attendance-days", "attendance-day-$date"); tag("attendance-day-$date").performClick(); idle() }
    private fun back() { compose.onNodeWithText(inlineText(R.string.inline_back_5db5cac5)).performClick(); idle() }
    private fun add(kind: String, time: String) {
        val count = controller.state.value!!.draft!!.operations.size
        scroll("attendance-correction-editor", "attendance-correction-time")
        compose.onAllNodesWithText(attendanceLabel(kind)).onLast().performScrollTo().performClick()
        tag("attendance-correction-time").performTextReplacement(time)
        scroll("attendance-correction-editor", "attendance-add-operation"); tag("attendance-add-operation").performClick(); idle()
        compose.waitUntil(10000) { controller.state.value!!.draft!!.operations.size == count + 1 }
        assertEquals(kind, controller.state.value!!.draft!!.operations.last().getValue("eventKind").jsonPrimitive.content)
    }
    private fun request(date: String, attach: Boolean): String {
        day(date); scroll("attendance-day-detail", "attendance-new-correction"); tag("attendance-new-correction").performClick(); idle()
        add("clock_in", "${date}T09:00"); add("break_start", "${date}T12:00"); add("break_end", "${date}T13:00"); add("clock_out", "${date}T18:00")
        scroll("attendance-correction-editor", "attendance-correction-reason"); tag("attendance-correction-reason").performTextReplacement("M2B isolated learning attendance correction")
        if (attach) attachSyntheticEvidence()
        assertEquals(4, controller.state.value!!.draft!!.operations.size)
        qa.screenshot("m2b-correction-four-operations")
        scroll("attendance-correction-editor", "attendance-submit-correction"); tag("attendance-submit-correction").performClick(); idle()
        val item = controller.state.value!!.correction!!
        assertEquals("pending", item.status); assertTrue(item.canCancel); assertFalse(item.canReview)
        tag("attendance-approve").assertDoesNotExist()
        if (attach) assertEquals(1, item.attachments.size)
        qa.screenshot("m2b-own-pending-correction")
        return item.id
    }
    private fun attachSyntheticEvidence() {
        val context = compose.activity
        val name = "M2B-learning-${System.currentTimeMillis()}.png"
        val uri = context.contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, ContentValues().apply { put(MediaStore.MediaColumns.DISPLAY_NAME, name); put(MediaStore.MediaColumns.MIME_TYPE, "image/png"); put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS) })!!
        try {
            val bitmap = Bitmap.createBitmap(32, 32, Bitmap.Config.ARGB_8888).apply { eraseColor(Color.rgb(40, 100, 180)) }
            context.contentResolver.openOutputStream(uri)!!.use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }; bitmap.recycle()
            scroll("attendance-correction-editor", "attendance-attachment"); tag("attendance-attachment").performClick()
            var clicked = false
            val automation = InstrumentationRegistry.getInstrumentation().uiAutomation
            repeat(30) {
                if (!clicked) {
                    // ByText also matches “Preview the file ...” content descriptions. Select the exact title's item root.
                    var node = automation.rootInActiveWindow?.findAccessibilityNodeInfosByText(name)?.firstOrNull { it.text?.toString() == name }
                    repeat(10) { if (node != null && !clicked) { if (node!!.viewIdResourceName?.endsWith(":id/item_root") == true) clicked = node!!.performAction(AccessibilityNodeInfo.ACTION_CLICK); else node = node!!.parent } }
                    if (!clicked) Thread.sleep(300)
                }
            }
            assertTrue("The system document picker must select the synthetic file", clicked)
            compose.waitUntil(60000) { controller.state.value?.draft?.attachments?.size == 1 || controller.state.value?.error != null }
            idle(); assertEquals(name, controller.state.value!!.draft!!.attachments.single().filename)
            qa.screenshot("m2b-private-attachment-uploaded")
        } finally { context.contentResolver.delete(uri, null, null) }
    }
    @Test fun correctionWithdrawReviewAndRealEvidenceCalculation() {
        assumeTrue(qa.args.getString("attendanceCorrection") == "true")
        val date = qa.arg("correctionDate")
        if (model.state.value.boot == null) qa.login() else { qa.waitFor(R.string.home); qa.idle(); qa.selectCompany(qa.arg("companyName")) }
        open()
        val cancelledId = request(date, attach = false)
        scroll("attendance-correction-detail", "attendance-cancel-correction"); tag("attendance-cancel-correction").performClick(); idle()
        assertEquals("cancelled", controller.state.value!!.correction!!.status); qa.screenshot("m2b-withdrawn-correction")
        back()
        val id = request(date, attach = true)
        back(); back(); qa.logout()

        qa.login("hr"); open(); tag("attendance-tab-corrections").performClick(); idle()
        compose.onNodeWithText(inlineText(R.string.inline_to_review_afcd9c66)).performClick(); idle()
        scroll("attendance-corrections", "attendance-correction-$id"); tag("attendance-correction-$id").performClick(); idle()
        assertTrue(controller.state.value!!.correction!!.canReview); assertFalse(controller.state.value!!.correction!!.canCancel)
        qa.screenshot("m2b-hr-correction-before")
        scroll("attendance-correction-detail", "attendance-review-reason"); tag("attendance-review-reason").performTextReplacement("Reviewed synthetic attendance evidence")
        scroll("attendance-correction-detail", "attendance-approve"); tag("attendance-approve").performClick()
        compose.onNodeWithText(inlineText(R.string.inline_confirm_563fd5ab)).performClick(); idle()
        assertEquals("approved", controller.state.value!!.correction!!.status); qa.screenshot("m2b-hr-approved")
        val api = qa.api()
        val company = qa.arg("companyId")
        val approved: AttendanceCorrection = runBlocking { api.attendanceRead(company, "correction", mapOf("id" to id)) }
        val cancelled: AttendanceCorrection = runBlocking { api.attendanceRead(company, "correction", mapOf("id" to cancelledId)) }
        assertEquals("approved", approved.status); assertEquals("cancelled", cancelled.status)
        val bytes = runBlocking { api.attendanceFile(company, approved.attachments.single().id) }
        assertEquals(approved.attachments.single().sha256.lowercase(), payloadHash(bytes))
        back(); tag("attendance-tab-days").performClick(); idle()
        compose.onNodeWithText(inlineText(R.string.inline_choose_9c299238)).performClick()
        val person: AttendancePerson = runBlocking { api.attendanceRead<Page<AttendancePerson>>(company, "people", mapOf("month" to date.take(7))).items.single { it.id == qa.arg("personId") } }
        compose.onNodeWithText("${person.name} · ${person.personCode}").performClick(); idle()
        scroll("attendance-days", "attendance-day-$date"); tag("attendance-day-$date").performClick(); idle()
        scroll("attendance-day-detail", "attendance-calculate"); tag("attendance-calculate").performClick(); idle()
        val calculation = controller.state.value!!.calculation!!
        assertEquals("attendance_evidence", calculation.getValue("sourceKind").jsonPrimitive.content)
        assertEquals("ready", calculation.getValue("status").jsonPrimitive.content)
        assertEquals(480, calculation.getValue("buckets").jsonObject.getValue("normalMinutes").jsonPrimitive.int)
        assertEquals(4, calculation.getValue("eventIds").jsonArray.size)
        assertTrue(calculation.getValue("correctionIds").jsonArray.any { it.jsonPrimitive.content == id })
        scroll("attendance-day-detail", "schedule-preview"); qa.screenshot("m2b-evidence-calculation")
        tag("attendance-day-detail").performScrollToNode(hasText(inlineText(R.string.inline_save_evidence_calculation_05edf806)))
        compose.onNodeWithText(inlineText(R.string.inline_save_evidence_calculation_05edf806)).performClick(); idle()
        val saved = attendanceJson.decodeFromJsonElement<AttendanceCalculationMetadata>(controller.state.value!!.calculation!!)
        assertNotNull(saved.id); assertEquals(true, saved.sourceCurrent)
        tag("attendance-day-detail").performScrollToNode(hasText(inlineText(R.string.inline_source_evidence_is_still_current_808afe40)))
        compose.onNodeWithText(inlineText(R.string.inline_source_evidence_is_still_current_808afe40)).assertExists()
        qa.screenshot("m2b-saved-evidence-current")
        tag("attendance-day-detail").performScrollToNode(hasText(inlineText(R.string.inline_create_timesheet_drafts_b056ae50)))
        compose.onNodeWithText(inlineText(R.string.inline_create_timesheet_drafts_b056ae50)).performClick(); idle()
        assertEquals("attendance_drafts_created", controller.state.value!!.message)
        compose.onNodeWithText(inlineText(R.string.inline_ok_3215dae8)).performClick()
        val drafts = runBlocking { api.timesheets(company, date.take(7), "draft").items.filter { it.personId == person.id && it.date == date } }
        assertEquals(1, drafts.size); assertEquals(480, drafts.single().normalMinutes); assertEquals("draft", drafts.single().status)
        qa.screenshot("m2b-drafts-created-not-approved")
        back(); back(); qa.logout()
        qa.login(); open(); tag("attendance-tab-corrections").performClick(); idle()
        scroll("attendance-corrections", "attendance-correction-$id"); tag("attendance-correction-$id").performClick(); idle()
        assertEquals("approved", controller.state.value!!.correction!!.status); assertFalse(controller.state.value!!.correction!!.canCancel)
        qa.screenshot("m2b-employee-approved-history")
        back(); back(); qa.logout()
    }
}
