package com.workpasshub.android

import com.workpasshub.android.ui.*
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Test

class ClaimDraftEditTest {
 @Test fun attachmentDisplayIndexesPreserveAllAssociations() {
  val d=Json.parseToJsonElement("""{"receipts":[{"attachmentIds":["a","b","shared"]},{"attachmentIds":["c","d","shared"]}]}""").jsonObject
  assertEquals(listOf(1),claimAttachmentReceiptIndexes(d,"a"))
  assertEquals(listOf(2),claimAttachmentReceiptIndexes(d,"d"))
  assertEquals(listOf(1,2),claimAttachmentReceiptIndexes(d,"shared"))
  assertEquals(emptyList<Int>(),claimAttachmentReceiptIndexes(d,"unlinked"))
  assertEquals(emptyList<Int>(),claimAttachmentReceiptIndexes(d,""))
 }
 private fun draft(): JsonObject = Json.parseToJsonElement("""{"purpose":"Travel","duplicateAcknowledgment":"old review","receipts":[{"occurredOn":"2026-10-29","merchant":"Taxi","receiptNumber":"A","originalCurrency":"SGD","originalCents":1250,"entryMode":"manual","confirmedFields":true,"attachmentIds":["file-a"]}]}""").jsonObject
 @Test fun unlinkKeepsFileSeparateAndClearsDuplicateReview() {
  val original = draft()
  assertTrue(claimAttachmentLinked(original, "file-a"))
  val result = unlinkClaimReceipt(original, "file-a")!!
  assertFalse(claimAttachmentLinked(result, "file-a"))
  assertTrue(claimAttachmentLinked(original, "file-a"))
  assertNull(result["duplicateAcknowledgment"])
  assertNull(unlinkClaimReceipt(original, "missing"))
 }
 @Test fun editPreservesAttachmentsAndClearsStaleReview() {
  val d=draft(); val first=claimEditRows(d).single(); val second=first.copy(original=JsonObject(first.original + ("attachmentIds" to JsonArray(listOf(JsonPrimitive("file-b"))))),merchant="Bus",number="B",amount="2.30")
  val result=buildClaimEditedDraft(d," New ",listOf(first,second),"SGD")!!
  assertNull(result["duplicateAcknowledgment"]); assertEquals("New",result["purpose"]!!.jsonPrimitive.content)
  assertEquals("file-a",result["receipts"]!!.jsonArray[0].jsonObject["attachmentIds"]!!.jsonArray[0].jsonPrimitive.content)
  assertEquals(230L,result["receipts"]!!.jsonArray[1].jsonObject["originalCents"]!!.jsonPrimitive.long)
  assertNotNull(d["duplicateAcknowledgment"])
 }
 @Test fun refusesUnconfirmedInvalidPrecisionAndUnsupportedOriginal() {
  val d=draft(); val row=claimEditRows(d).single()
  assertNull(buildClaimEditedDraft(d,"x",listOf(row.copy(amount="1.001")),"SGD"))
  assertNull(buildClaimEditedDraft(d,"x",listOf(row.copy(confirmed=false)),"SGD"))
  val ocr=JsonObject(d + ("receipts" to JsonArray(listOf(JsonObject(row.original + ("entryMode" to JsonPrimitive("ocr_confirmed")))))))
  assertFalse(editableClaimDraft(ocr,"SGD")); assertNull(buildClaimEditedDraft(ocr,"x",listOf(row),"SGD"))
  assertFalse(editableClaimDraft(d,"USD"))
 }
 @Test fun attachmentAssociatesOnlySelectedRowAndDisallowsReuse() {
  val d=draft(); val first=d["receipts"]!!.jsonArray.single().jsonObject
  val second=JsonObject(first + mapOf("merchant" to JsonPrimitive("Bus"),"attachmentIds" to JsonArray(emptyList())))
  val multi=JsonObject(d + ("receipts" to JsonArray(listOf(first,second))))
  assertNull(linkClaimReceipt(multi,1,"file-a"))
  val linked=linkClaimReceipt(multi,1,"file-b")!!
  assertEquals("file-a",linked["receipts"]!!.jsonArray[0].jsonObject["attachmentIds"]!!.jsonArray[0].jsonPrimitive.content)
  assertEquals("file-b",linked["receipts"]!!.jsonArray[1].jsonObject["attachmentIds"]!!.jsonArray[0].jsonPrimitive.content)
  assertNull(linked["duplicateAcknowledgment"])
 }
}
