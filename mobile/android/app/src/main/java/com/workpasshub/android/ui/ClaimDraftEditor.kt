package com.workpasshub.android.ui

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.workpasshub.android.R
import kotlinx.serialization.json.*
import java.math.BigDecimal
import java.time.LocalDate
import java.util.Currency

internal data class ClaimReceiptEdit(val original: JsonObject, val date: String, val merchant: String, val number: String, val amount: String, val confirmed: Boolean, val fxEntry: ClaimFxEntry = ClaimFxEntry(currency = (original["originalCurrency"] as? JsonPrimitive)?.contentOrNull ?: ""))
private fun JsonObject.text(k: String) = (this[k] as? JsonPrimitive)?.contentOrNull ?: ""
internal fun editableClaimDraft(draft: JsonObject, currency: String): Boolean = runCatching {
    require(draft["mileage"] == null || draft["mileage"] is JsonNull)
    val rows = draft["receipts"]?.jsonArray ?: return false
    rows.isNotEmpty() && rows.all { val r = it.jsonObject; val source = r.text("originalCurrency"); r.text("entryMode") == "manual" && validClaimCurrency(source) && validClaimCurrency(currency) && (if (source == currency) r["fx"] == null || r["fx"] is JsonNull else claimFxFromReceipt(r, currency) != null) && r["ocrSuggestionId"] == null }
}.getOrDefault(false)
internal fun claimEditRows(draft: JsonObject, targetCurrency: String = ""): List<ClaimReceiptEdit> = draft["receipts"]!!.jsonArray.map {
    val r = it.jsonObject
    val digits = Currency.getInstance(r.text("originalCurrency")).defaultFractionDigits
    ClaimReceiptEdit(r, r.text("occurredOn"), r.text("merchant"), r.text("receiptNumber"), BigDecimal(r["originalCents"]!!.jsonPrimitive.long).movePointLeft(digits).toPlainString(), r["confirmedFields"]?.jsonPrimitive?.booleanOrNull == true, claimFxFromReceipt(r, targetCurrency) ?: ClaimFxEntry(currency = r.text("originalCurrency")))
}
internal fun buildClaimEditedDraft(draft: JsonObject, purpose: String, rows: List<ClaimReceiptEdit>, currency: String): JsonObject? {
    if (!editableClaimDraft(draft, currency) || purpose.isBlank() || purpose.length > 500 || rows.isEmpty() || rows.size > 10) return null
    val result = rows.map { row ->
        val source = row.fxEntry.currency
        if (!validClaimCurrency(source)) return null
        val cents = claimMinorUnits(row.amount, source) ?: return null
        if (runCatching { LocalDate.parse(row.date).toString() == row.date }.getOrDefault(false).not() || row.merchant.isBlank() || !row.confirmed) return null
        val fx = if (source != currency) claimFxForEntry(row.fxEntry, currency) ?: return null else null
        JsonObject((row.original - "fx") + mapOf("occurredOn" to JsonPrimitive(row.date), "merchant" to JsonPrimitive(row.merchant.trim()), "receiptNumber" to JsonPrimitive(row.number.trim()), "originalCurrency" to JsonPrimitive(source), "originalCents" to JsonPrimitive(cents), "confirmedFields" to JsonPrimitive(true)) + (fx?.let { mapOf("fx" to it) } ?: emptyMap()))
    }
    return JsonObject((draft - "duplicateAcknowledgment") + mapOf("purpose" to JsonPrimitive(purpose.trim()), "receipts" to JsonArray(result)))
}
internal fun linkClaimReceipt(draft: JsonObject, index: Int, id: String): JsonObject? {
    val rows = draft["receipts"]?.jsonArray?.map { it.jsonObject } ?: return null
    if (id.isBlank() || index !in rows.indices || rows.withIndex().any { (i, r) -> i != index && (r["attachmentIds"] as? JsonArray)?.any { it.jsonPrimitive.content == id } == true }) return null
    val ids = (rows[index]["attachmentIds"] as? JsonArray)?.toList() ?: emptyList()
    if (ids.size >= 5 && ids.none { it.jsonPrimitive.content == id }) return null
    val updated = rows.mapIndexed { i, row -> if (i == index) JsonObject(row + ("attachmentIds" to JsonArray((ids + JsonPrimitive(id)).distinct()))) else row }
    return JsonObject((draft - "duplicateAcknowledgment") + ("receipts" to JsonArray(updated)))
}
internal fun claimAttachmentLinked(draft: JsonObject, id: String): Boolean =
    id.isNotBlank() && (draft["receipts"] as? JsonArray)?.any { entry ->
        ((entry as? JsonObject)?.get("attachmentIds") as? JsonArray)?.any { (it as? JsonPrimitive)?.contentOrNull == id } == true
    } == true
internal fun claimAttachmentReceiptIndexes(draft: JsonObject, id: String): List<Int> {
    if (id.isBlank()) return emptyList()
    return ((draft["receipts"] as? JsonArray) ?: JsonArray(emptyList())).mapIndexedNotNull { index, entry ->
        val ids = ((entry as? JsonObject)?.get("attachmentIds") as? JsonArray) ?: return@mapIndexedNotNull null
        if (ids.any { (it as? JsonPrimitive)?.contentOrNull == id }) index + 1 else null
    }
}
internal fun unlinkClaimReceipt(draft: JsonObject, id: String): JsonObject? {
    val rows = (draft["receipts"] as? JsonArray)?.map { it as? JsonObject ?: return null } ?: return null
    val count = rows.sumOf { row -> (row["attachmentIds"] as? JsonArray)?.count { (it as? JsonPrimitive)?.contentOrNull == id } ?: 0 }
    if (id.isBlank() || count != 1) return null
    val updated = rows.map { row -> JsonObject(row + ("attachmentIds" to JsonArray((row["attachmentIds"] as? JsonArray ?: return null).filterNot { (it as? JsonPrimitive)?.contentOrNull == id }))) }
    return JsonObject((draft - "duplicateAcknowledgment") + ("receipts" to JsonArray(updated)))
}

internal class ClaimReceiptEditorState(val draft: JsonObject, val currency: String) {
    val supported = editableClaimDraft(draft, currency)
    val purpose = mutableStateOf(draft.text("purpose"))
    val rows = mutableStateOf(if (supported) claimEditRows(draft, currency) else emptyList())
    val invalid = mutableStateOf(false)
    val remove = mutableStateOf<Int?>(null)
}

@Composable internal fun ClaimDraftEditor(draft: JsonObject, currency: String, busy: Boolean, attachments: List<JsonObject>, readReceipt: suspend (String) -> ByteArray, cancel: () -> Unit, save: (JsonObject) -> Unit, editorState: ClaimReceiptEditorState? = null) {
    val fallback = remember(draft, currency) { ClaimReceiptEditorState(draft, currency) }
    val editor = editorState ?: fallback
    val supported = editor.supported
    var purpose by editor.purpose
    var rows by editor.rows
    var invalid by editor.invalid
    var remove by editor.remove
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(stringResource(R.string.claim_edit_0), style = MaterialTheme.typography.titleMedium)
        if (!supported) Text(stringResource(R.string.claim_edit_8)) else {
            Text(stringResource(R.string.claim_edit_9), style = MaterialTheme.typography.bodySmall)
            if (invalid) Text(stringResource(R.string.claim_edit_7), color = MaterialTheme.colorScheme.error)
            OutlinedTextField(purpose, { purpose = it.take(500) }, label = { Text(stringResource(R.string.claim_copy_13)) }, enabled = !busy, modifier = Modifier.fillMaxWidth())
            rows.forEachIndexed { index, row ->
                fun update(value: ClaimReceiptEdit) { rows = rows.toMutableList().also { it[index] = value } }
                Text(stringResource(R.string.claim_edit_4, index + 1), style = MaterialTheme.typography.titleSmall)
                OutlinedTextField(row.date, { update(row.copy(date=it.take(10), confirmed=false)) }, label = { Text(stringResource(R.string.claim_copy_9)) }, enabled = !busy, modifier = Modifier.fillMaxWidth())
                OutlinedTextField(row.merchant, { update(row.copy(merchant=it.take(160), confirmed=false)) }, label = { Text(stringResource(R.string.claim_copy_10)) }, enabled = !busy, modifier = Modifier.fillMaxWidth())
                OutlinedTextField(row.number, { update(row.copy(number=it.take(100), confirmed=false)) }, label = { Text(stringResource(R.string.claim_copy_11)) }, enabled = !busy, modifier = Modifier.fillMaxWidth())
                ClaimFxInputs(row.fxEntry, currency, !busy) { fx, currencyChanged -> update(row.copy(fxEntry=fx, amount=if (currencyChanged) "" else row.amount, confirmed=false)) }
                OutlinedTextField(row.amount, { update(row.copy(amount=it.take(20), confirmed=false)) }, label = { Text(stringResource(R.string.claim_fx_entry_source, row.fxEntry.currency)) }, keyboardOptions = KeyboardOptions(keyboardType=KeyboardType.Decimal), enabled = !busy, modifier = Modifier.fillMaxWidth())
                Text(stringResource(R.string.claim_edit_5, (row.original["attachmentIds"] as? JsonArray)?.size ?: 0))
                val linked = (row.original["attachmentIds"] as? JsonArray)?.mapNotNull { (it as? JsonPrimitive)?.contentOrNull } ?: emptyList()
                val linkedImages = attachments.filter { it.text("id") in linked }
                key(linked.joinToString("|"), linkedImages.joinToString("|") { it.text("id") + ":" + it.text("state") }) {
                    ClaimReceiptOcr(linkedImages, row.fxEntry.currency, busy, readReceipt) { field, value ->
                        update(when (field) {
                            "date" -> row.copy(date = value, confirmed = false)
                            "number" -> row.copy(number = value, confirmed = false)
                            "amount" -> row.copy(amount = value, confirmed = false)
                            else -> row
                        })
                    }
                }
                Row { Checkbox(row.confirmed, { update(row.copy(confirmed=it)) }, enabled = !busy); Text(stringResource(R.string.claim_edit_6)) }
                if (rows.size > 1) OutlinedButton(enabled=!busy, onClick={ if ((row.original["attachmentIds"] as? JsonArray)?.isNotEmpty() == true) remove=index else rows=rows.filterIndexed { i, _ -> i != index } }) { Text(stringResource(R.string.claim_edit_3)) }
            }
            if (rows.size < 10) OutlinedButton(enabled=!busy, onClick={
                val raw = buildJsonObject { put("occurredOn", ""); put("merchant", ""); put("receiptNumber", ""); put("originalCurrency", currency); put("originalCents", 0); put("entryMode", "manual"); put("confirmedFields", false); put("attachmentIds", JsonArray(emptyList())) }
                rows = rows + ClaimReceiptEdit(raw,"","","","",false)
            }) { Text(stringResource(R.string.claim_edit_2)) }
            Button(enabled=!busy, onClick={ val updated=buildClaimEditedDraft(editor.draft,purpose,rows,editor.currency); if (updated == null) invalid=true else save(updated) }) { Text(stringResource(R.string.claim_edit_1)) }
        }
        OutlinedButton(enabled=!busy, onClick=cancel) { Text(stringResource(R.string.claim_copy_1)) }
    }
    remove?.let { index -> AlertDialog(onDismissRequest={ remove=null }, title={ Text(stringResource(R.string.claim_edit_3)) }, text={ Text(stringResource(R.string.claim_edit_13)) }, confirmButton={ TextButton(onClick={ rows=rows.filterIndexed { i,_ -> i != index }; remove=null }) { Text(stringResource(R.string.claim_edit_3)) } }, dismissButton={ TextButton(onClick={ remove=null }) { Text(stringResource(R.string.claim_copy_1)) } }) }
}
