package com.workpasshub.android

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.workpasshub.android.ui.WorkPassViewModel
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.time.LocalDate
import java.util.Locale

/** Uses only API/UI symbols present in the archived 0.6.0 APK. Never invokes a new C3 controller. */
@RunWith(AndroidJUnit4::class)
class LiveLegacyWorkLimitQaTest {
    @get:Rule val compose=createAndroidComposeRule<MainActivity>()
    @Test fun oldApkCannotBypassServerLimitAndKeepsDraft(){
        val qa=QaUi(compose);assumeTrue(qa.args.getString("workLimits")=="true"&&qa.args.getString("phase")=="legacy")
        @Suppress("DEPRECATION") val version=compose.activity.packageManager.getPackageInfo(compose.activity.packageName,0).versionName
        assertEquals("0.6.0",version)
        val model=compose.runOnIdle{ViewModelProvider(compose.activity)[WorkPassViewModel::class.java]}
        fun idle(allowError:Boolean=false){compose.waitUntil(100_000){!model.state.value.loading&&!model.state.value.busy};if(!allowError)assertNull(model.state.value.error)}
        val root=Json.parseToJsonElement(File(compose.activity.getExternalFilesDir(null),"qa-c3-cases.json").readText()).jsonObject
        assertEquals("seeded-by-real-http",root.getValue("status").jsonPrimitive.content);assertEquals(qa.arg("companyId"),root.getValue("companyId").jsonPrimitive.content)
        val case=root.getValue("cases").jsonObject.getValue(qa.arg("scenario")).jsonObject
        val id=case.getValue("timesheetId").jsonPrimitive.content;val date=case.getValue("date").jsonPrimitive.content
        idle();if(model.state.value.boot!=null)qa.logout();qa.login("reviewer");qa.nav("time");idle()
        if(model.state.value.month!=date.take(7)){compose.onNodeWithText(model.state.value.month).performScrollTo().performClick();qa.selectDate(LocalDate.parse(date));idle()}
        val list=compose.onNode(hasScrollToIndexAction());list.performScrollToNode(hasTestTag("time-$id"))
        compose.onNode(hasText(qa.text(R.string.submit)) and hasAnyAncestor(hasTestTag("time-$id"))).performClick();qa.node(R.string.ok).performClick();idle(allowError=true)
        assertFalse(model.state.value.error.isNullOrBlank());qa.node(R.string.error_title).assertExists();compose.onNodeWithTag("limit-create-evaluation").assertDoesNotExist()
        qa.screenshot("c3-${qa.arg("scenario")}-${Locale.getDefault().language}-legacy-server-block")
        val row=runBlocking{qa.api().conflictTimesheet(qa.arg("companyId"),id)}!!;assertEquals("draft",row.status)
        qa.node(R.string.ok).performClick();idle();qa.logout()
    }
}
