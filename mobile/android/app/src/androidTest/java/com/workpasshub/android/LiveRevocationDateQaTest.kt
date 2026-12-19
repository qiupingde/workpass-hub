package com.workpasshub.android

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.workpasshub.android.data.WorkPassApi
import com.workpasshub.android.ui.WorkPassViewModel
import com.workpasshub.android.ui.payroll.PayrollDateDisplay
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class LiveRevocationDateQaTest {
 @get:Rule val compose=createAndroidComposeRule<MainActivity>()
 private val qa by lazy { QaUi(compose) }
 private val model by lazy { compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] } }
 private val c get()=model.entitlementController
 private fun tag(s:String)=compose.onNodeWithTag(s)
 private fun ready(){compose.waitUntil(90_000){!model.state.value.loading&&!model.state.value.busy};assertNull(model.state.value.error)}
 private fun api()=WorkPassApi((compose.activity.application as WorkPassApplication).sessionStore,BuildConfig.DEFAULT_SERVER_URL,true)
 private fun login(){
  if(model.tenantLogin.state.value.selected!=null)tag("login-change-company").performScrollTo().performClick()
  tag("login-company-search").performTextReplacement("JOURNEY2026");compose.waitUntil(90_000){model.tenantLogin.state.value.searched||model.tenantLogin.state.value.searchFailed};assertFalse(model.tenantLogin.state.value.searchFailed);tag("login-company-${qa.arg("companyId")}").performScrollTo().performClick()
  tag("login-employee-number").performTextReplacement("WK-1001");tag("login-password").performTextReplacement(qa.arg("password"));tag("login-password").performImeAction();compose.waitUntil(90_000){!model.state.value.loading&&!model.state.value.busy&&(model.state.value.boot!=null||model.state.value.error!=null)};ready()
 }
 private fun view(expectedLanguage:String){
  qa.inbox();ready();val notice=runBlocking{api().inbox(qa.arg("companyId")).items.single{it.sourceType=="leave_revocation"&&it.sourceId==qa.arg("revocationId")}}
  compose.onNode(hasScrollToIndexAction()).performScrollToNode(hasTestTag("inbox-${notice.id}"))
  val expected=PayrollDateDisplay.date("2026-12-07",expectedLanguage)!!
  compose.onNode(hasText(expected) and hasAnyAncestor(hasTestTag("inbox-${notice.id}"))).assertExists()
  val expectedTimestamp=PayrollDateDisplay.instant(notice.createdAt,model.state.value.boot!!.company!!.timezone,languageTag=expectedLanguage)!!
  compose.onNode(hasText(expectedTimestamp) and hasAnyAncestor(hasTestTag("inbox-${notice.id}"))).assertExists()
  qa.screenshot("revocation-localized-inbox-$expectedLanguage")
  compose.onNode(hasText(qa.text(R.string.leave_open)) and hasAnyAncestor(hasTestTag("inbox-${notice.id}"))).performScrollTo().performClick()
  compose.waitUntil(90_000){c.state.value?.revocation?.id==qa.arg("revocationId")&&c.state.value?.loading==false};assertNull(c.state.value!!.error)
  compose.onNodeWithText(expected).assertExists();Thread.sleep(1500);qa.screenshot("revocation-localized-detail-$expectedLanguage")
 }
 @Test fun inboxAndExactDetailDisplayLocalizedBusinessDates(){
  login();view("en")
  compose.onNodeWithContentDescription(qa.text(R.string.inline_back_5db5cac5)).performClick();compose.waitUntil(90_000){c.state.value==null};ready();qa.nav("profile")
  tag("language-settings").performScrollTo().performClick();tag("language-option-zh").performScrollTo().performClick();tag("language-apply").performClick()
  compose.waitUntil(30_000){compose.activity.resources.configuration.locales[0].language=="zh"};Thread.sleep(1500);view("zh")
 }
}
