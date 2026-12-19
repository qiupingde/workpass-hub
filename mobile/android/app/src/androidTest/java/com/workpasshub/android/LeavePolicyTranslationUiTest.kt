package com.workpasshub.android

import androidx.activity.compose.setContent
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.workpasshub.android.data.*
import com.workpasshub.android.i18n.AppLanguage
import com.workpasshub.android.ui.*
import org.junit.After
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** Employee form using synthetic tenant policy, without network or submission. */
@RunWith(AndroidJUnit4::class)
class LeavePolicyTranslationUiTest {
 @get:Rule val compose = createAndroidComposeRule<MainActivity>()
 private val languages get() = (compose.activity.application as WorkPassApplication).languages
 private var previous: AppLanguage? = null
 @After fun restore() { previous?.let { lang -> compose.activityRule.scenario.onActivity { languages.select(lang, it) } } }
 @Test fun selectedPolicyAndChoiceUseSameTenantTranslation() {
  previous = languages.currentState().selected
  compose.activityRule.scenario.onActivity { languages.select(AppLanguage.CHINESE, it) }
  compose.waitUntil(20_000) { languages.currentState().effective == AppLanguage.CHINESE }
  val def = LeavePolicyDefinition("QA", "Synthetic Annual", "annual", 480, "09:00", entitlementMode="manual", allowedUnits=listOf("day"), nameTranslations=mapOf("zh" to "合成年假"))
  val policy = LeavePolicy("p", "p", 1, 1, "published", true, def)
  val state = WorkPassState(leaveConfiguration=LeaveConfiguration(managed=true, policies=listOf(policy)), leaveDraft=LeaveDraft(policyId="p"))
  compose.activityRule.scenario.onActivity { activity ->
   val model = ViewModelProvider(activity)[WorkPassViewModel::class.java]
   activity.setContent { WorkPassTheme { LeaveEditor(state, model) } }
  }
  compose.onNodeWithTag("leave-policy").assertTextContains("合成年假", substring = true).performClick()
  compose.onNodeWithText("合成年假").assertIsDisplayed()
  compose.onNodeWithText("Synthetic Annual").assertDoesNotExist()
 }
}
