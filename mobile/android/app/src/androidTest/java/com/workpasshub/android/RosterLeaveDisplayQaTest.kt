package com.workpasshub.android

import androidx.compose.material3.MaterialTheme
import android.graphics.Bitmap
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.onRoot
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.workpasshub.android.data.LeaveSegment
import com.workpasshub.android.data.LeavePreview
import com.workpasshub.android.data.LeaveYearBreakdown
import com.workpasshub.android.data.LeaveFormatCapabilities
import com.workpasshub.android.data.rosterDisplaySegments
import com.workpasshub.android.ui.RosterLeaveDetails
import com.workpasshub.android.ui.LeavePreviewCard
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** Isolated presentation fixture only; does not enable or test the public roster flow. */
@RunWith(AndroidJUnit4::class)
class RosterLeaveDisplayQaTest {
 @get:Rule val compose=createComposeRule()
 @Test fun displaysSeparateAnnualChargesAndBalances() {
  val segments=listOf(LeaveSegment("2029-12-31",1320,1440,120,"2029-12-31"),LeaveSegment("2030-01-01",0,60,60,"2029-12-31"))
  val preview=LeavePreview(managed=true,canSubmit=true,calculationMode="roster",policyId="p",durationMinutes=180,segments=segments,availableMinutes=300,yearBreakdown=listOf(LeaveYearBreakdown(2029,120,300),LeaveYearBreakdown(2030,60,240)))
  compose.setContent { MaterialTheme { LeavePreviewCard(preview,"Asia/Singapore") } }
  compose.onNodeWithText("Balance year: 2029").assertExists()
  compose.onNodeWithText("Balance year: 2030").assertExists()
  compose.onNodeWithText("120 min").assertExists()
  compose.onNodeWithText("60 min").assertExists()
  compose.onNodeWithText("300 min").assertExists()
  compose.onNodeWithText("240 min").assertExists()
 }
 @Test fun displaysValidatedCrossYearNightShift() {
  val segments=listOf(LeaveSegment("2029-12-31",1320,1440,120,"2029-12-31"),LeaveSegment("2030-01-01",0,60,60,"2029-12-31"))
  val preview=LeavePreview(managed=true,canSubmit=true,calculationMode="roster",policyId="p",durationMinutes=180,segments=segments)
  val validated=requireNotNull(rosterDisplaySegments(preview,LeaveFormatCapabilities(fixedAvailable=true,rosterRead=true),"roster","p"))
  compose.setContent { MaterialTheme { RosterLeaveDetails(validated) } }
  compose.onAllNodesWithText("2029",substring=true).assertCountEquals(3)
  compose.onAllNodesWithText("2030",substring=true).assertCountEquals(1)
  compose.onNodeWithText("22:00–24:00",substring=true).assertExists()
  compose.onNodeWithText("00:00–01:00",substring=true).assertExists()
 }
 @Test fun displaysBusinessAndCalendarDatesForCrossMidnight() {
  val segments=listOf(LeaveSegment("2030-01-07",1320,1440,120,"2030-01-07"),LeaveSegment("2030-01-08",0,60,60,"2030-01-07"))
  compose.setContent { MaterialTheme { RosterLeaveDetails(segments) } }
  compose.onAllNodesWithText("Business day",substring=true).assertCountEquals(2)
  compose.onAllNodesWithText("Calendar day",substring=true).assertCountEquals(2)
  compose.onNodeWithText("22:00–24:00",substring=true).assertExists()
  compose.onNodeWithText("00:00–01:00",substring=true).assertExists()
  val file=File(InstrumentationRegistry.getInstrumentation().targetContext.getExternalFilesDir(null),"roster-display-fixture.png")
  file.outputStream().use { compose.onRoot().captureToImage().asAndroidBitmap().compress(Bitmap.CompressFormat.PNG,100,it) }
 }
}
