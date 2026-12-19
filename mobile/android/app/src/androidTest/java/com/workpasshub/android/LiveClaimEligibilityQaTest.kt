package com.workpasshub.android

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.espresso.Espresso
import com.workpasshub.android.data.ApiException
import com.workpasshub.android.data.WorkPassApi
import com.workpasshub.android.ui.Destination
import com.workpasshub.android.ui.WorkPassViewModel
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.*
import okhttp3.OkHttpClient
import okhttp3.Request
import java.util.concurrent.TimeUnit
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class LiveClaimEligibilityQaTest {
 @get:Rule val compose=createAndroidComposeRule<MainActivity>()
 private val qa by lazy{QaUi(compose)}
 private val model get()=compose.runOnIdle{ViewModelProvider(compose.activity)[WorkPassViewModel::class.java]}
 private fun tag(s:String)=compose.onNodeWithTag(s)
 private fun text(id:Int)=compose.activity.getString(id)
 private fun api()=WorkPassApi((compose.activity.application as WorkPassApplication).sessionStore,BuildConfig.DEFAULT_SERVER_URL,true)
 private fun control(mode:String){OkHttpClient.Builder().callTimeout(90,TimeUnit.SECONDS).build().newCall(Request.Builder().url("http://127.0.0.1:3415/__qa?mode=$mode").build()).execute().use{assertEquals(200,it.code)}}
 private fun login(company:String,number:String){
  compose.waitUntil(90_000){!model.state.value.loading&&!model.state.value.busy}
  if(model.tenantLogin.state.value.selected!=null)tag("login-change-company").performScrollTo().performClick()
  tag("login-company-search").performTextReplacement("JOURNEY2026");compose.waitUntil(90_000){model.tenantLogin.state.value.searched||model.tenantLogin.state.value.searchFailed};assertFalse(model.tenantLogin.state.value.searchFailed)
  tag("login-company-$company").performScrollTo().performClick();tag("login-employee-number").performTextReplacement(number);tag("login-password").performTextReplacement(qa.arg("password"));tag("login-password").performImeAction()
  compose.waitUntil(90_000){!model.state.value.loading&&!model.state.value.busy&&(model.state.value.boot!=null||model.state.value.error!=null)};assertNull(model.state.value.error);assertNotNull(model.state.value.boot)
 }
 private fun openClaims(){val active=model;compose.runOnIdle{active.navigate(Destination.CLAIMS)};compose.waitUntil(90_000){runCatching{tag("claims-screen").performScrollToNode(hasTestTag("claim-eligibility-date"));true}.getOrDefault(false)}}
 private fun select(category:String){tag("claims-screen").performScrollToNode(hasTestTag("claim-category-$category"));tag("claim-category-$category").performClick()}
 private fun date(value:String){tag("claims-screen").performScrollToNode(hasTestTag("claim-eligibility-date"));tag("claim-eligibility-date").performTextReplacement(value)}
 private fun waitBucket(value:String){compose.waitUntil(90_000){runCatching{tag("claims-screen").performScrollToNode(hasTestTag("claim-eligibility-bucket-0"));tag("claim-eligibility-bucket-0").assert(hasAnyDescendant(hasText(value,substring=true)));true}.getOrDefault(false)}}
 private fun contains(tagName:String, value:String){tag(tagName).assert(hasAnyDescendant(hasText(value,substring=true)))}
 @Test fun eligibilityChangesWithCategoryDateTenantSessionAndNetwork(){
  login(qa.arg("companyA"),qa.arg("workerNumber"));openClaims();select("zero");date("2026-10-29");waitBucket("2026-10")
  contains("claim-eligibility-per-claim","0.00");contains("claim-eligibility-bucket-0","0.00");contains("claim-eligibility-bucket-1","50.00")
  select("travel");compose.waitUntil(90_000){runCatching{contains("claim-eligibility-per-claim","50.00");true}.getOrDefault(false)};waitBucket("2026-10")
  contains("claim-eligibility-bucket-0","100.00");contains("claim-eligibility-bucket-0","12.00");contains("claim-eligibility-bucket-0","23.00");contains("claim-eligibility-bucket-0","65.00");Espresso.closeSoftKeyboard();qa.screenshot("claim-eligibility-travel")
  // Publish a new policy behind the still-open client; retry must refresh
  // configuration as well as allowance or its version can never match.
  control("policy");date("2026-11-01");compose.waitUntil(90_000){compose.onAllNodesWithText(text(R.string.claim_eligibility_3)).fetchSemanticsNodes().isNotEmpty()}
  compose.onAllNodesWithTag("claim-eligibility-bucket-0").assertCountEquals(0)
  tag("claims-screen").performScrollToNode(hasText(text(R.string.claim_eligibility_4)));compose.onNodeWithText(text(R.string.claim_eligibility_4)).performClick()
  waitBucket("2026-11");contains("claim-eligibility-per-claim","46.00");contains("claim-eligibility-bucket-0","0.00");contains("claim-eligibility-bucket-0","100.00")
  // The same category now uses mileage; refresh must render its new inputs and allowance.
  control("mileage");tag("claims-screen").performScrollToNode(hasText(text(R.string.claim_copy_22)));compose.onNodeWithText(text(R.string.claim_copy_22)).performScrollTo().performClick()
  compose.waitUntil(90_000){runCatching {tag("claims-screen").performScrollToNode(hasTestTag("claim-mileage-distance"));true}.getOrDefault(false)}
  waitBucket("2026-11");contains("claim-eligibility-per-claim","46.00")
  val mileageBefore=runBlocking{api().claims(qa.arg("companyA"),"own").jsonArray.map{it.jsonObject["id"]!!.jsonPrimitive.content}.toSet()}
  tag("claim-mileage-distance").performScrollTo().performTextReplacement("12.5")
  tag("claim-mileage-route").performScrollTo().performTextReplacement("Synthetic office to site")
  compose.onNode(hasText(text(R.string.claim_copy_13)) and hasSetTextAction()).performScrollTo().performTextReplacement("Synthetic mileage visit")
  tag("claim-create").performScrollTo().assertIsEnabled().performClick()
  compose.waitUntil(90_000){runCatching{runBlocking{api().claims(qa.arg("companyA"),"own").jsonArray.any{it.jsonObject["id"]!!.jsonPrimitive.content !in mileageBefore && it.jsonObject["amountCents"]?.jsonPrimitive?.intOrNull==625 && it.jsonObject["status"]?.jsonPrimitive?.content=="draft"}}}.getOrDefault(false)}
  val mileageId=runBlocking{api().claims(qa.arg("companyA"),"own").jsonArray.single{it.jsonObject["id"]!!.jsonPrimitive.content !in mileageBefore && it.jsonObject["amountCents"]?.jsonPrimitive?.intOrNull==625}.jsonObject["id"]!!.jsonPrimitive.content}
  compose.waitUntil(90_000){runCatching{tag("claims-screen").performScrollToNode(hasText(text(R.string.claim_copy_18)));compose.onNodeWithText(text(R.string.claim_copy_18)).assertIsEnabled();true}.getOrDefault(false)}
  compose.onNodeWithText(text(R.string.claim_copy_18)).performClick()
  compose.waitUntil(90_000){runCatching{runBlocking{api().claims(qa.arg("companyA"),"detail",mapOf("id" to mileageId)).jsonObject["status"]!!.jsonPrimitive.content=="submitted"}}.getOrDefault(false)}
  val selfReview=runCatching{runBlocking{api().claims(qa.arg("companyA"),"review")}}.exceptionOrNull();assertTrue(selfReview is ApiException && selfReview.status in listOf(403,404))
  control("restore");tag("claims-screen").performScrollToNode(hasText(text(R.string.claim_copy_22)));compose.onNodeWithText(text(R.string.claim_copy_22)).performScrollTo().performClick()
  waitBucket("2026-11");contains("claim-eligibility-per-claim","46.00")
  control("fail");date("2026-12-01");compose.waitUntil(90_000){compose.onAllNodesWithText(text(R.string.claim_eligibility_3)).fetchSemanticsNodes().isNotEmpty()}
  compose.onAllNodesWithTag("claim-eligibility-bucket-0").assertCountEquals(0);tag("claims-screen").performScrollToNode(hasText(text(R.string.claim_eligibility_3)));Espresso.closeSoftKeyboard();qa.screenshot("claim-eligibility-error");tag("claim-create").performScrollTo().assertIsNotEnabled()
  control("normal");tag("claims-screen").performScrollToNode(hasText(text(R.string.claim_eligibility_4)));compose.onNodeWithText(text(R.string.claim_eligibility_4)).performClick();waitBucket("2026-12")
  val active=model;compose.runOnIdle{active.switchCompany(qa.arg("companyB"))};compose.waitUntil(90_000){!model.state.value.busy&&!model.state.value.loading&&model.state.value.boot?.company?.id==qa.arg("companyB")};openClaims();date("2026-10-29");waitBucket("2026-10");contains("claim-eligibility-per-claim","33.00")
  val foreignClaim=runCatching{runBlocking{api().claims(qa.arg("companyB"),"detail",mapOf("id" to mileageId))}}.exceptionOrNull();assertTrue(foreignClaim is ApiException && foreignClaim.status in listOf(403,404))
  val denied=runCatching{runBlocking{api().claims(qa.arg("companyB"),"eligibility",mapOf("personId" to qa.arg("personA"),"category" to "travel","occurredOn" to "2026-10-29"))}}.exceptionOrNull();assertTrue(denied is ApiException && denied.status in listOf(403,404))
  val before=runBlocking{api().claims(qa.arg("companyB"),"own").jsonArray.count{it.jsonObject["amountCents"]?.jsonPrimitive?.intOrNull==111 && it.jsonObject["status"]?.jsonPrimitive?.content=="draft"}}
  fun field(id:Int,value:String){compose.onNode(hasText(text(id)) and hasSetTextAction()).performScrollTo().performTextReplacement(value)}
  field(R.string.claim_copy_10,"Synthetic allowance merchant");field(R.string.claim_copy_11,"ALLOWANCE-QA");tag("claim-new-amount").performScrollTo().performTextReplacement("1.11");field(R.string.claim_copy_13,"Synthetic eligible draft")
  tag("claims-screen").performScrollToNode(hasText(text(R.string.claim_copy_44)));compose.onNode(isToggleable() and hasAnySibling(hasText(text(R.string.claim_copy_44)))).performClick()
  tag("claim-create").performScrollTo().assertIsEnabled().performClick()
  compose.waitUntil(90_000){runCatching{runBlocking{api().claims(qa.arg("companyB"),"own").jsonArray.count{it.jsonObject["amountCents"]?.jsonPrimitive?.intOrNull==111 && it.jsonObject["status"]?.jsonPrimitive?.content=="draft"}>before}}.getOrDefault(false)}
  compose.runOnIdle{active.signOut()};compose.waitUntil(90_000){!model.state.value.busy&&!model.state.value.loading&&model.state.value.boot==null};login(qa.arg("companyA"),qa.arg("supervisorNumber"));compose.runOnIdle{active.navigate(Destination.CLAIMS)}
  compose.waitUntil(90_000){compose.onAllNodesWithText(text(R.string.claim_copy_6)).fetchSemanticsNodes().isNotEmpty()};compose.onAllNodesWithTag("claim-eligibility-panel").assertCountEquals(0)
  compose.onNodeWithText(text(R.string.claim_copy_6)).performClick()
  compose.waitUntil(90_000){runCatching{tag("claims-screen").performScrollToNode(hasTestTag("claim-open-$mileageId"));true}.getOrDefault(false)}
  tag("claim-open-$mileageId").performClick()
  compose.waitUntil(90_000){runCatching{tag("claims-screen").performScrollToNode(hasText(text(R.string.claim_copy_21)));true}.getOrDefault(false)}
  compose.onNode(hasText(text(R.string.claim_copy_21)) and hasSetTextAction()).performScrollTo().performTextReplacement("Synthetic supervisor review")
  compose.onNodeWithText(text(R.string.claim_copy_19)).performScrollTo().assertIsEnabled().performClick()
  compose.waitUntil(90_000){runCatching{runBlocking{api().claims(qa.arg("companyA"),"detail",mapOf("id" to mileageId)).jsonObject["status"]!!.jsonPrimitive.content=="approved"}}.getOrDefault(false)}
 }
}
