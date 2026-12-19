package com.workpasshub.android.ui

import android.provider.OpenableColumns
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.BackHandler
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.ui.unit.dp
import com.workpasshub.android.R
import com.workpasshub.android.data.canReadOwnClaims
import com.workpasshub.android.data.resolveClaimView
import com.workpasshub.android.data.claimFinanceAmounts
import com.workpasshub.android.data.canReadFinanceClaims
import com.workpasshub.android.data.canPageFinanceClaims
import com.workpasshub.android.data.parseClaimFinancePage
import com.workpasshub.android.data.canPageOwnClaims
import com.workpasshub.android.data.parseClaimOwnPage
import com.workpasshub.android.data.canReadPendingClaims
import com.workpasshub.android.data.canPagePendingClaims
import com.workpasshub.android.data.ClaimPageCursor
import com.workpasshub.android.data.parseClaimPendingPage
import com.workpasshub.android.data.ClaimEligibilityKey
import com.workpasshub.android.data.ClaimEligibilitySnapshot
import com.workpasshub.android.data.forKey
import com.workpasshub.android.data.parseClaimEligibility
import com.workpasshub.android.data.ApiException
import com.workpasshub.android.data.singaporeToday
import com.workpasshub.android.i18n.AppLanguageRuntime
import com.workpasshub.android.ui.payroll.PayrollDateDisplay
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.delay
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.*
import java.io.ByteArrayOutputStream
import java.math.BigDecimal
import java.math.RoundingMode
import java.util.Currency
import java.util.Locale
import java.text.NumberFormat
import java.util.UUID
import java.time.LocalDate

internal fun claimMinorUnits(text: String, currency: String): Long? = runCatching {
    val raw = text.trim().replace(',', '.')
    require(raw.length <= 20 && raw.matches(Regex("[0-9]+(\\.[0-9]+)?")))
    val digits = Currency.getInstance(currency).defaultFractionDigits
    require(digits in 0..3 && raw.substringAfter('.', "").length <= digits)
    val units = BigDecimal(raw).movePointRight(digits).setScale(0, RoundingMode.UNNECESSARY).longValueExact()
    require(units in 1..1_000_000_000); units
}.getOrNull()
internal fun claimInputError(hasCategory: Boolean, amount: String, minor: Long?, dateValid: Boolean, merchant: String, purpose: String, confirmed: Boolean): String? = when {
    !hasCategory -> "CATEGORY_REQUIRED"
    minor == null && amount.isNotBlank() -> "INVALID_AMOUNT"
    minor == null || !dateValid || merchant.isBlank() || purpose.isBlank() || !confirmed -> "UNKNOWN"
    else -> null
}

private fun JsonObject.obj(key: String): JsonObject = this[key] as? JsonObject ?: JsonObject(emptyMap())
private fun JsonObject.arr(key: String): List<JsonElement> = (this[key] as? JsonArray)?.toList() ?: emptyList()
private fun JsonObject.str(key: String): String = (this[key] as? JsonPrimitive)?.contentOrNull ?: ""
private fun JsonObject.num(key: String): Int = (this[key] as? JsonPrimitive)?.intOrNull ?: 0
private fun JsonObject.flag(key: String): Boolean = (this[key] as? JsonPrimitive)?.booleanOrNull == true
private fun claimDisplayDate(value: String, languageTag: String = AppLanguageRuntime.currentTag()): String = PayrollDateDisplay.date(value, languageTag) ?: value
@Composable internal fun ClaimAttachmentDescription(draft: JsonObject, fileId: String, mimeType: String, modifier: Modifier = Modifier) {
    val indexes = claimAttachmentReceiptIndexes(draft, fileId)
    Column(modifier) {
        Text(mimeType)
        Text(if (indexes.isEmpty()) stringResource(R.string.claim_file_unlinked) else indexes.map { stringResource(R.string.claim_edit_4, it) }.joinToString(" · "), style = MaterialTheme.typography.bodySmall)
    }
}
private fun JsonObject.name(): String = obj("display").obj("nameResolution").str("text")
internal fun claimAmount(cents: Int, currency: String): String = runCatching {
    val unit = Currency.getInstance(currency)
    NumberFormat.getCurrencyInstance(Locale.forLanguageTag(AppLanguageRuntime.currentTag())).apply { this.currency = unit; minimumFractionDigits = unit.defaultFractionDigits.coerceAtLeast(0); maximumFractionDigits = minimumFractionDigits }.format(BigDecimal(cents).movePointLeft(unit.defaultFractionDigits.coerceAtLeast(0)))
}.getOrElse { "$currency $cents" }
@Composable internal fun ClaimReceiptSummary(receipt: JsonObject, index: Int, currency: String, languageTag: String = AppLanguageRuntime.currentTag()) {
    Column(Modifier.fillMaxWidth().testTag("claim-receipt-summary-$index"), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = androidx.compose.ui.Alignment.Top) {
            Text("${stringResource(R.string.claim_edit_4, index)} · ${claimDisplayDate(receipt.str("occurredOn"), languageTag)}", Modifier.weight(1f), style = MaterialTheme.typography.labelLarge)
            Text(claimAmount(receipt.num("originalCents"), receipt.str("originalCurrency")), style = MaterialTheme.typography.titleSmall)
        }
        Text(receipt.str("merchant"), style = MaterialTheme.typography.bodyMedium)
        ClaimFxDetails(receipt, currency, ::claimAmount)
    }
}
private fun claimListAmount(row: JsonObject): String? {
    val value = row["amountCents"] as? JsonPrimitive ?: return null
    if (value.isString) return null
    val cents = value.intOrNull ?: return null
    val currency = row.str("currency")
    return if (cents in 1..1_000_000_000 && validClaimCurrency(currency)) claimAmount(cents, currency) else null
}
private fun statusResource(value: String): Int = when (value) { "draft" -> R.string.claim_copy_35; "submitted" -> R.string.claim_copy_36; "approved" -> R.string.claim_copy_37; "rejected" -> R.string.claim_copy_38; "withdrawn" -> R.string.claim_copy_39; "partially_paid" -> R.string.claim_copy_40; "paid" -> R.string.claim_copy_41; else -> R.string.claim_copy_26 }
internal fun claimErrorResource(value: String): Int = when (value) {
    "FX_ENTRY_INVALID" -> R.string.claim_fx_entry_invalid
    "INVALID_MILEAGE" -> R.string.claim_mileage_6
    "CLAIM_DRAFT_INCONSISTENT" -> R.string.claim_draft_integrity
    "CLAIM_STATE_CHANGED" -> R.string.claim_state_changed
    "ATTACHMENT_IN_USE" -> R.string.claim_attachment_in_use
    "CLAIM_QUOTA_CORRUPT" -> R.string.claim_quota_integrity
    "CATEGORY_REQUIRED" -> R.string.claim_category_required
    "RECEIPT_ATTACHMENT_REQUIRED" -> R.string.claim_error_0
    "POLICY_LIMIT_UNCONFIGURED", "PER_CLAIM_LIMIT_EXCEEDED", "QUOTA_EXCEEDED" -> R.string.claim_error_1
    "POLICY_UPDATED_REVIEW_REQUIRED" -> R.string.claim_error_2
    "DUPLICATE_ACKNOWLEDGMENT_REQUIRED", "DUPLICATE_RECEIPT_IN_DRAFT" -> R.string.claim_error_3
    "PERMISSION_DENIED", "SUBJECT_NOT_ELIGIBLE", "CLAIM_APPLICANT_CHANGED", "OUTSIDE_ELIGIBILITY" -> R.string.claim_error_4
    "INVALID_AMOUNT" -> R.string.claim_error_5
    "CLAIM_NOT_EDITABLE" -> R.string.claim_edit_12
    "RECEIPT_ATTACHMENT_DUPLICATE" -> R.string.claim_edit_11
    else -> R.string.claim_copy_29
}
internal fun claimKnownFailure(code: String): Boolean = code in setOf(
    "CLAIM_DRAFT_INCONSISTENT", "CLAIM_STATE_CHANGED", "CLAIM_QUOTA_CORRUPT", "ATTACHMENT_IN_USE", "RECEIPT_ATTACHMENT_REQUIRED", "POLICY_LIMIT_UNCONFIGURED", "PER_CLAIM_LIMIT_EXCEEDED", "POLICY_UPDATED_REVIEW_REQUIRED", "DUPLICATE_ACKNOWLEDGMENT_REQUIRED", "DUPLICATE_RECEIPT_IN_DRAFT", "PERMISSION_DENIED", "SUBJECT_NOT_ELIGIBLE", "CLAIM_APPLICANT_CHANGED", "OUTSIDE_ELIGIBILITY", "ATTACHMENT_NOT_FOUND", "CLAIM_NOT_EDITABLE", "CLAIM_NOT_SUBMITTABLE", "CLAIM_NOT_REVIEWABLE", "RECEIPT_ATTACHMENT_DUPLICATE"
)
internal fun claimFailureIsDefinite(status: Int?, code: String, previouslyUncertain: Boolean): Boolean =
    status != null && status in 400..499 && claimKnownFailure(code) && !previouslyUncertain
internal fun canWithdrawClaimDraft(capability: Boolean, locked: Boolean, loading: Boolean, recoveryUnavailable: Boolean, unlinkedCount: Int, staged: Boolean, editing: Boolean, reason: String): Boolean =
    capability && !locked && !loading && !recoveryUnavailable && unlinkedCount == 0 && !staged && !editing && reason.isNotBlank()
private data class ClaimPending(val run: suspend () -> JsonObject, val done: (JsonObject) -> Unit, var uncertain: Boolean = false)
private data class PickedClaim(val filename: String, val mime: String, val bytes: ByteArray)

@OptIn(ExperimentalLayoutApi::class)
@Composable internal fun ClaimScreen(state: WorkPassState, model: WorkPassViewModel) {
    val company = state.boot?.company?.id ?: return
    val ticket = model.claimTicket()
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var revision by remember(company, ticket) { mutableIntStateOf(0) }
    var config by remember(company, ticket) { mutableStateOf<JsonObject?>(null) }
    var rows by remember(company, ticket) { mutableStateOf<List<JsonObject>>(emptyList()) }
    var boundPerson by remember(company, ticket) { mutableStateOf<String?>(null) }
    var boundView by remember(company, ticket) { mutableStateOf<String?>(null) }
    var pageCursor by remember(company, ticket) { mutableStateOf<ClaimPageCursor?>(null) }
    var nextPage by remember(company, ticket) { mutableStateOf<ClaimPageCursor?>(null) }
    var detail by remember(company, ticket) { mutableStateOf<JsonObject?>(null) }
    var selected by remember(company, ticket) { mutableStateOf("") }
    var view by remember(company, ticket) { mutableStateOf(if (state.boot?.membership?.personId == null) "review" else "own") }
    var loading by remember(company, ticket) { mutableStateOf(false) }
    var busy by remember(company, ticket) { mutableStateOf(false) }
    var error by remember(company, ticket) { mutableStateOf("") }
    var pending by remember(company, ticket) { mutableStateOf<ClaimPending?>(null) }
    var category by remember(company, ticket) { mutableStateOf("") }
    var date by remember(company, ticket) { mutableStateOf(singaporeToday()) }
    var merchant by remember(company, ticket) { mutableStateOf("") }
    var receiptNumber by remember(company, ticket) { mutableStateOf("") }
    var amount by remember(company, ticket) { mutableStateOf("") }
    var distance by remember(company, ticket) { mutableStateOf("") }
    var route by remember(company, ticket) { mutableStateOf("") }
    var purpose by remember(company, ticket) { mutableStateOf("") }
    var confirmed by remember(company, ticket) { mutableStateOf(false) }
    var reason by remember(company, ticket) { mutableStateOf("") }
    var duplicateReason by remember(company, ticket, selected) { mutableStateOf("") }
    var hasDuplicate by remember(company, ticket, selected) { mutableStateOf(false) }
    var unlinkedUploads by remember(company, ticket, selected) { mutableStateOf<List<JsonObject>>(emptyList()) }
    var recoveryUnavailable by remember(company, ticket, selected) { mutableStateOf(false) }
    var uploadToken by remember(company, ticket, selected) { mutableStateOf("") }
    var attachmentId by remember(company, ticket, selected) { mutableStateOf("") }
    var editVersion by remember(company, ticket, selected) { mutableStateOf<Int?>(null) }
    // The detail card is a LazyColumn item and can leave composition while editing.
    var receiptEditor by remember(company, ticket, selected) { mutableStateOf<ClaimReceiptEditorState?>(null) }
    var mileageEditor by remember(company, ticket, selected) { mutableStateOf<ClaimMileageEditorState?>(null) }
    var receiptIndex by remember(company, ticket, selected) { mutableIntStateOf(0) }
    var discardAttachment by remember(company, ticket, selected) { mutableStateOf(false) }
    var discardUploadToken by remember(company, ticket, selected) { mutableStateOf<String?>(null) }
    var unlinkAttachment by remember(company, ticket, selected) { mutableStateOf(false) }
    var withdrawReason by remember(company, ticket, selected) { mutableStateOf("") }
    var download by remember(company, ticket, selected) { mutableStateOf<String?>(null) }
    val locked = busy || pending != null || editVersion != null
    // An uploaded file has to be added and linked before another claim or file
    // is opened; otherwise its in-memory token can be silently replaced.
    val staged = uploadToken.isNotEmpty() || attachmentId.isNotEmpty()
    BackHandler(enabled = locked || staged) { }
    BackHandler(enabled = !locked && !staged) { model.navigate(Destination.HOME) }
    LaunchedEffect(locked, staged, ticket) { model.setClaimLock(ticket, locked || staged) }
    LaunchedEffect(company, ticket, revision, view, pageCursor) {
        loading = true
        rows = emptyList(); nextPage = null
        try {
            val fresh = model.claimRead(ticket, company, "configuration").jsonObject
            val currentPerson = fresh.str("personId")
            if (boundPerson != null && boundPerson != currentPerson) {
                selected = ""; detail = null; uploadToken = ""; attachmentId = ""; editVersion = null
                boundPerson = currentPerson
                if (pageCursor != null) { pageCursor = null; return@LaunchedEffect }
            }
            boundPerson = currentPerson
            val capabilities = fresh.obj("capabilities")
            val effective = resolveClaimView(view, currentPerson, capabilities)
            if (boundView != null && boundView != effective) {
                selected = ""; detail = null
                boundView = effective
                if (pageCursor != null) { pageCursor = null; return@LaunchedEffect }
            }
            boundView = effective
            val mayReadPending = canReadPendingClaims(capabilities)
            val allowed = when (effective) { "own" -> canReadOwnClaims(capabilities, currentPerson); "finance" -> canReadFinanceClaims(capabilities); else -> mayReadPending }
            if (!allowed) {
                config = fresh; selected = ""; detail = null; pageCursor = null; nextPage = null; error = "PERMISSION_DENIED"
                return@LaunchedEffect
            }
            val paged = when (effective) { "review" -> canPagePendingClaims(capabilities); "finance" -> canPageFinanceClaims(capabilities); else -> canPageOwnClaims(capabilities) }
            val page = if (allowed && paged) {
                val params = pageCursor?.let { mapOf("cursorAt" to it.createdAt.toString(), "cursorId" to it.id) } ?: emptyMap()
                when (effective) {
                    "review" -> parseClaimPendingPage(model.claimRead(ticket, company, "pending-page", params), company, pageCursor)
                    "finance" -> parseClaimFinancePage(model.claimRead(ticket, company, "finance-page", params), company, pageCursor)
                    else -> parseClaimOwnPage(model.claimRead(ticket, company, "own-page", params), company, fresh.str("personId"), pageCursor)
                }
            } else null
            val list = page?.items ?: if (allowed && !paged) model.claimRead(ticket, company, effective).jsonArray.map { it.jsonObject } else emptyList()
            config = fresh; rows = list; nextPage = page?.nextCursor
            if (selected.isNotEmpty()) {
                val freshDetail = model.claimRead(ticket, company, "detail", mapOf("id" to selected)).jsonObject
                if (effective == "finance") require(freshDetail.str("id") == selected && freshDetail.str("companyId") == company && freshDetail.str("status") in setOf("approved", "partially_paid", "paid"))
                val duplicate = if (freshDetail.str("status") == "draft" && freshDetail.obj("capabilities").flag("edit")) model.claimRead(ticket, company, "duplicates", mapOf("id" to selected)).jsonObject.flag("hasPossibleDuplicate") else false
                val unlinked = if (freshDetail.str("status") == "draft" && freshDetail.obj("capabilities").flag("edit")) try {
                    model.claimUnlinkedUploads(ticket, company, selected).also { recoveryUnavailable = false }
                } catch (e: CancellationException) { throw e } catch (_: Exception) { recoveryUnavailable = true; emptyList() } else { recoveryUnavailable = false; emptyList() }
                unlinkedUploads = unlinked
                detail = freshDetail; hasDuplicate = duplicate; duplicateReason = freshDetail.obj("draft").str("duplicateAcknowledgment")
            }
            error = ""
        } catch (e: CancellationException) { throw e } catch (e: Exception) {
            detail = null
            if (e is ApiException && e.status in listOf(401, 403, 404)) { config = null; rows = emptyList(); selected = "" }
            error = "UNKNOWN"
        }
        finally { loading = false }
    }
    val shownView = config?.let { resolveClaimView(view, it.str("personId"), it.obj("capabilities")) } ?: view
    fun execute(task: ClaimPending) {
        if (busy || (pending != null && pending !== task)) return
        model.setClaimLock(ticket, true); pending = task; busy = true; error = ""
        scope.launch {
            try { val value = task.run(); pending = null; task.done(value); revision++ }
            catch (e: CancellationException) { throw e }
            catch (e: Exception) {
                val definite = e is ApiException && claimFailureIsDefinite(e.status, e.message ?: "", task.uncertain)
                if (definite) { pending = null; error = (e as ApiException).message ?: "UNKNOWN" }
                else { task.uncertain = true; error = "UNKNOWN_RESULT" }
            } finally { busy = false; model.setClaimLock(ticket, pending != null || editVersion != null) }
        }
    }
    fun command(action: String, input: JsonObject, done: (JsonObject) -> Unit = {}) {
        val frozen = JsonObject(input + ("operationKey" to JsonPrimitive(UUID.randomUUID().toString())))
        execute(ClaimPending(run = { model.claimWrite(ticket, company, action, frozen) }, done = done))
    }
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null && !locked && selected.isNotEmpty()) scope.launch {
            busy = true
            try {
                val data = withContext(Dispatchers.IO) {
                    val mime = context.contentResolver.getType(uri) ?: ""
                    require(mime in listOf("image/png", "image/jpeg", "application/pdf"))
                    val filename = context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { if (it.moveToFirst()) it.getString(0) else null } ?: "receipt"
                    val bytes = context.contentResolver.openInputStream(uri)?.use { stream ->
                        val out = ByteArrayOutputStream(); val buffer = ByteArray(8192)
                        while (true) { val n = stream.read(buffer); if (n < 0) break; require(out.size() + n <= 3145728); out.write(buffer, 0, n) }; out.toByteArray()
                    } ?: throw IllegalArgumentException()
                    require(bytes.isNotEmpty()); PickedClaim(filename, mime, bytes)
                }
                busy = false
                val requestId = selected; val uploadId = UUID.randomUUID().toString()
                execute(ClaimPending(run = { model.claimUpload(ticket, company, requestId, uploadId, data.filename, data.mime, data.bytes) }, done = { uploadToken = it.str("uploadToken") }))
            } catch (e: CancellationException) { throw e } catch (_: Exception) { error = "UNKNOWN"; busy = false }
        }
    }
    val saver = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/octet-stream")) { uri ->
        val id = download; download = null
        if (uri != null && id != null) scope.launch {
            busy = true
            try { val bytes = model.claimDownload(ticket, company, selected, id); withContext(Dispatchers.IO) { context.contentResolver.openOutputStream(uri)?.use { it.write(bytes) } ?: throw IllegalArgumentException() } }
            catch (e: CancellationException) { throw e } catch (_: Exception) { error = "UNKNOWN" } finally { busy = false }
        }
    }
    val categories = config?.arr("categories")?.map { it.jsonObject }?.filter { it.obj("definition").str("mode") in listOf("receipt", "mileage") } ?: emptyList()
    LaunchedEffect(categories.size, category) { if (category.isEmpty() && categories.size == 1) category = categories.single().str("category") }
    val chosenCategory = categories.firstOrNull { it.str("category") == category }
    val mileageMode = chosenCategory?.obj("definition")?.str("mode") == "mileage"
    var fxEntry by remember(company, ticket, category, chosenCategory?.str("currency")) { mutableStateOf(ClaimFxEntry(currency = chosenCategory?.str("currency").orEmpty())) }
    val personId = config?.str("personId").orEmpty()
    val key = if (shownView == "own" && !staged && config?.obj("capabilities")?.flag("create") == true &&
        personId.isNotBlank() && chosenCategory != null && chosenCategory.str("policyId").isNotBlank() &&
        chosenCategory.num("policyRevision") > 0 && runCatching { LocalDate.parse(date).toString() == date }.getOrDefault(false))
        ClaimEligibilityKey(company, ticket, personId, category, date, chosenCategory.str("policyId"), chosenCategory.num("policyRevision"), chosenCategory.str("currency"), revision)
      else null
    var allowance by remember(company, ticket) { mutableStateOf<ClaimEligibilitySnapshot?>(null) }
    var allowanceError by remember(company, ticket) { mutableStateOf<ClaimEligibilityKey?>(null) }
    LaunchedEffect(key) {
        allowance = null; allowanceError = null
        if (key != null) try {
            delay(250) // Avoid sending a request for every date keystroke.
            val response = model.claimRead(ticket, company, "eligibility", mapOf("personId" to key.person, "category" to key.category, "occurredOn" to key.date))
            val validated = parseClaimEligibility(response, key, key.currency)
            currentCoroutineContext().ensureActive()
            allowance = ClaimEligibilitySnapshot(key, validated)
        } catch (e: CancellationException) { throw e } catch (_: Exception) {
            currentCoroutineContext().ensureActive()
            allowanceError = key
        }
    }
    val shownAllowance = allowance.forKey(key)
    val mayCreate = shownAllowance?.let { it.eligible && it.perClaim.mode != "unset" && it.buckets.none { bucket -> bucket.mode == "unset" } } == true
    val current = detail
    if (discardAttachment && current != null && attachmentId.isNotEmpty()) AlertDialog(
        onDismissRequest = { if (!locked) discardAttachment = false },
        title = { Text(stringResource(R.string.claim_discard_attachment)) },
        text = { Text(stringResource(R.string.claim_discard_retention)) },
        confirmButton = { TextButton(enabled = !locked, onClick = {
            discardAttachment = false
            command("attachment.remove", buildJsonObject { put("id", selected); put("version", current.num("version")); put("attachmentId", attachmentId) }) { attachmentId = "" }
        }, modifier = Modifier.testTag("claim-confirm-discard")) { Text(stringResource(R.string.claim_discard_attachment)) } },
        dismissButton = { TextButton(enabled = !locked, onClick = { discardAttachment = false }) { Text(stringResource(R.string.cancel)) } },
    )
    if (discardUploadToken != null && current != null) AlertDialog(
        onDismissRequest = { if (!locked) discardUploadToken = null },
        title = { Text(stringResource(R.string.claim_discard_upload)) },
        text = { Text(stringResource(R.string.claim_discard_upload_confirm)) },
        confirmButton = { TextButton(enabled = !locked && !loading, onClick = {
            val token = discardUploadToken ?: return@TextButton
            discardUploadToken = null
            command("attachment.discardUpload", buildJsonObject { put("id", selected); put("version", current.num("version")); put("uploadToken", token) }) {
                if (uploadToken == token) uploadToken = ""
            }
        }, modifier = Modifier.testTag("claim-confirm-discard-upload")) { Text(stringResource(R.string.claim_discard_upload)) } },
        dismissButton = { TextButton(enabled = !locked, onClick = { discardUploadToken = null }) { Text(stringResource(R.string.cancel)) } },
    )
    if (unlinkAttachment && current != null && attachmentId.isNotEmpty()) AlertDialog(
        onDismissRequest = { if (!locked) unlinkAttachment = false },
        title = { Text(stringResource(R.string.claim_unlink_file)) },
        text = { Text(stringResource(R.string.claim_unlink_confirm)) },
        confirmButton = { TextButton(enabled = !locked && !loading, onClick = {
            unlinkAttachment = false
            val updated = unlinkClaimReceipt(current.obj("draft"), attachmentId)
            if (updated == null) error = "CLAIM_STATE_CHANGED"
            else command("draft.edit", buildJsonObject { put("id", selected); put("version", current.num("version")); put("draft", updated) })
        }, modifier = Modifier.testTag("claim-confirm-unlink")) { Text(stringResource(R.string.claim_unlink_file)) } },
        dismissButton = { TextButton(enabled = !locked, onClick = { unlinkAttachment = false }) { Text(stringResource(R.string.cancel)) } },
    )
    LazyColumn(Modifier.fillMaxSize().testTag("claims-screen"), contentPadding = PaddingValues(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        item { Text(stringResource(R.string.claim_copy_0), style = MaterialTheme.typography.headlineSmall) }
        item { Text(stringResource(R.string.claim_mileage_7), style = MaterialTheme.typography.bodySmall) }
        if (loading || busy) item { LinearProgressIndicator(Modifier.fillMaxWidth()) }
        if (pending != null) item { Column { Text(stringResource(R.string.claim_copy_27), color = MaterialTheme.colorScheme.error); Button(onClick = { pending?.let(::execute) }, enabled = !busy) { Text(stringResource(R.string.claim_copy_28)) } } }
        if (error.isNotEmpty() && pending == null) item { Text(stringResource(claimErrorResource(error)), color = MaterialTheme.colorScheme.error) }
        item { Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            if (config?.let { canReadOwnClaims(it.obj("capabilities"), it.str("personId")) } == true) FilterChip(shownView == "own", { view = "own"; pageCursor = null; selected = ""; detail = null }, enabled = !locked && !staged, label = { Text(stringResource(R.string.claim_copy_5)) })
            if (config?.obj("capabilities")?.let(::canReadPendingClaims) == true) FilterChip(shownView == "review", { view = "review"; pageCursor = null; selected = ""; detail = null }, enabled = !locked && !staged, label = { Text(stringResource(if (config?.obj("capabilities")?.flag("review") == true) R.string.claim_copy_6 else R.string.claim_pending_read_only)) })
            if (config?.obj("capabilities")?.let(::canReadFinanceClaims) == true) FilterChip(shownView == "finance", { view = "finance"; pageCursor = null; selected = ""; detail = null }, enabled = !locked && !staged, modifier = Modifier.testTag("claim-finance-tab"), label = { Text(stringResource(R.string.claim_finance_title)) })
            OutlinedButton(onClick = { pageCursor = null; detail = null; revision++ }, enabled = !locked && !staged) { Text(stringResource(R.string.claim_copy_22)) }
        } }
        if (shownView == "finance" && config != null) item {
            Text(stringResource(if (config?.obj("capabilities")?.let(::canPageFinanceClaims) == true) R.string.claim_finance_page_note else R.string.claim_finance_legacy_warning), style = MaterialTheme.typography.bodySmall)
        }
        if (shownView == "own" && config?.str("personId")?.isNotEmpty() == true) item {
            Text(stringResource(if (config?.obj("capabilities")?.let(::canPageOwnClaims) == true) R.string.claim_own_page_note else R.string.claim_own_legacy_warning), style = MaterialTheme.typography.bodySmall)
        }
        if (shownView == "review" && config != null) item {
            Text(stringResource(if (config?.obj("capabilities")?.let(::canPagePendingClaims) == true) R.string.claim_pending_page_note else R.string.claim_pending_legacy_warning), style = MaterialTheme.typography.bodySmall)
        }
        if (shownView == "own" && !staged && config?.obj("capabilities")?.flag("create") == true && categories.isNotEmpty()) item { Card { Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(stringResource(R.string.claim_copy_7), style = MaterialTheme.typography.titleMedium)
            categories.forEach { c -> FilterChip(category == c.str("category"), { if (category != c.str("category")) { category = c.str("category"); amount = ""; confirmed = false } }, enabled = !locked, modifier = Modifier.testTag("claim-category-${c.str("category")}"), label = { Text(c.name() + " (" + c.str("currency") + ")") }) }
            OutlinedTextField(date, { date = it.take(10); confirmed = false }, label = { Text(stringResource(R.string.claim_copy_9)) }, singleLine = true, enabled = !locked, modifier = Modifier.fillMaxWidth().testTag("claim-eligibility-date"))
            ClaimEligibilityPanel(enabled = key != null, value = shownAllowance, failed = key != null && allowanceError == key, retry = { revision++ })
            if (mileageMode) {
                OutlinedTextField(distance, { distance = it.take(20) }, label = { Text(stringResource(R.string.claim_mileage_4)) }, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal), enabled = !locked, modifier = Modifier.fillMaxWidth().testTag("claim-mileage-distance"))
                OutlinedTextField(route, { route = it.take(300) }, label = { Text(stringResource(R.string.claim_mileage_5)) }, enabled = !locked, modifier = Modifier.fillMaxWidth().testTag("claim-mileage-route"))
            } else {
            OutlinedTextField(merchant, { merchant = it.take(160); confirmed = false }, label = { Text(stringResource(R.string.claim_copy_10)) }, singleLine = true, enabled = !locked, modifier = Modifier.fillMaxWidth().testTag("claim-new-merchant"))
            OutlinedTextField(receiptNumber, { receiptNumber = it.take(100); confirmed = false }, label = { Text(stringResource(R.string.claim_copy_11)) }, singleLine = true, enabled = !locked, modifier = Modifier.fillMaxWidth().testTag("claim-new-number"))
            if (chosenCategory != null) ClaimFxInputs(fxEntry, chosenCategory.str("currency"), !locked) { value, changed -> fxEntry = value; if (changed) amount = ""; confirmed = false }
            OutlinedTextField(amount, { amount = it.take(20); confirmed = false }, label = { Text(stringResource(R.string.claim_fx_entry_source, fxEntry.currency)) }, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal), singleLine = true, enabled = !locked, modifier = Modifier.fillMaxWidth().testTag("claim-new-amount"))
            }
            OutlinedTextField(purpose, { purpose = it.take(500) }, label = { Text(stringResource(R.string.claim_copy_13)) }, enabled = !locked, modifier = Modifier.fillMaxWidth().testTag("claim-new-purpose"))
            if (!mileageMode) Row { Checkbox(confirmed, { confirmed = it }, enabled = !locked, modifier = Modifier.testTag("claim-new-confirm")); Text(stringResource(R.string.claim_copy_44)) }
            Button(enabled = !locked && !loading && mayCreate, modifier = Modifier.testTag("claim-create"), onClick = {
                val c = categories.firstOrNull { it.str("category") == category }
                if (mileageMode && c != null) {
                    val meters = claimMeters(distance)
                    if (meters == null || route.isBlank() || purpose.isBlank() || !runCatching { LocalDate.parse(date).toString() == date }.getOrDefault(false)) { error = "INVALID_MILEAGE"; return@Button }
                    val draft = buildJsonObject { put("purpose",purpose.trim()); putJsonArray("receipts") {}; put("mileage",buildJsonObject { put("meters",meters);put("occurredOn",date);put("route",route.trim()) }) }
                    command("draft.create", buildJsonObject { put("personId", config!!.str("personId")); put("category", category); put("draft", draft) }) { selected = it.str("id") }
                    return@Button
                }
                val minor = if (validClaimCurrency(fxEntry.currency)) claimMinorUnits(amount, fxEntry.currency) else null
                val validation = claimInputError(c != null, amount, minor, runCatching { LocalDate.parse(date).toString() == date }.getOrDefault(false), merchant, purpose, confirmed)
                if (validation != null || c == null || minor == null) { error = validation ?: "UNKNOWN"; return@Button }
                val fx = if (fxEntry.currency != c.str("currency")) claimFxForEntry(fxEntry, c.str("currency")) ?: run { error = "FX_ENTRY_INVALID"; return@Button } else null
                val draft = buildJsonObject { put("purpose", purpose.trim()); putJsonArray("receipts") { add(buildJsonObject { put("occurredOn", date); put("merchant", merchant.trim()); put("receiptNumber", receiptNumber.trim()); put("originalCurrency", fxEntry.currency); put("originalCents", minor); put("entryMode", "manual"); put("confirmedFields", true); if (fx != null) put("fx", fx); putJsonArray("attachmentIds") {} }) } }
                command("draft.create", buildJsonObject { put("personId", config!!.str("personId")); put("category", category); put("draft", draft) }) { selected = it.str("id") }
            }) { Text(stringResource(R.string.claim_copy_14)) }
        } } }
        if (!loading && error.isEmpty() && rows.isEmpty()) item { Text(stringResource(R.string.claim_copy_23)) }
        rows.forEach { row -> item(row.str("id")) { Card(Modifier.testTag("claim-row-${row.str("id")}")) { Column(Modifier.padding(16.dp)) {
            Text(listOf(row.str("personName"), row.name()).filter { it.isNotBlank() }.joinToString(" · "), style = MaterialTheme.typography.titleSmall)
            Text("${claimListAmount(row) ?: stringResource(R.string.claim_amount_unavailable)} · ${stringResource(statusResource(row.str("status")))}", style = MaterialTheme.typography.bodySmall)
            OutlinedButton(enabled = !locked && !staged, onClick = { selected = row.str("id"); detail = null; revision++ }, modifier = Modifier.testTag("claim-open-${row.str("id")}")) { Text(stringResource(R.string.claim_copy_24)) }
        } } } }
        if (((shownView == "review" && config?.obj("capabilities")?.let(::canPagePendingClaims) == true) || (shownView == "own" && config?.obj("capabilities")?.let(::canPageOwnClaims) == true) || (shownView == "finance" && config?.obj("capabilities")?.let(::canPageFinanceClaims) == true)) && (pageCursor != null || nextPage != null)) item {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (pageCursor != null) OutlinedButton(enabled = !locked && !staged && !loading, onClick = { pageCursor = null; selected = ""; detail = null }, modifier = Modifier.testTag("claim-page-first")) { Text(stringResource(R.string.claim_pending_first)) }
                nextPage?.let { cursor -> OutlinedButton(enabled = !locked && !staged && !loading, onClick = { pageCursor = cursor; selected = ""; detail = null }, modifier = Modifier.testTag("claim-page-next")) { Text(stringResource(R.string.claim_pending_next)) } }
            }
        }
        if (current != null) item { Card { Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(current.name(), style = MaterialTheme.typography.titleMedium)
            Text(current.str("personName")); Text(stringResource(statusResource(current.str("status")))); Text(current.obj("draft").str("purpose"))
            if (shownView == "finance") {
                val amounts = claimFinanceAmounts(current)
                if (amounts == null) Text(stringResource(R.string.claim_finance_unavailable), color = MaterialTheme.colorScheme.error)
                else {
                    Text(stringResource(R.string.claim_finance_paid, claimAmount(amounts.paidCents, amounts.currency)))
                    Text(stringResource(R.string.claim_finance_reserved, claimAmount(amounts.allocatedCents, amounts.currency)))
                }
            }
            (current.obj("draft")["mileage"] as? JsonObject)?.let { m ->
                val km = NumberFormat.getNumberInstance(Locale.forLanguageTag(AppLanguageRuntime.currentTag())).apply { maximumFractionDigits = 3 }.format(m.num("meters") / 1000.0)
                Text("${stringResource(R.string.claim_mileage_8)} · ${claimDisplayDate(m.str("occurredOn"))} · $km km")
                Text(m.str("route"), style = MaterialTheme.typography.bodyMedium)
                Text(claimAmount(current.num("amountCents"), current.str("currency")))
            }
            current.obj("draft").arr("receipts").forEachIndexed { index, entry ->
                val r = entry.jsonObject
                ClaimReceiptSummary(r, index + 1, current.str("currency"))
            }
            current.arr("attachments").map { it.jsonObject }.filter { it.str("state") == "active" }.forEach { file -> Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                ClaimAttachmentDescription(current.obj("draft"), file.str("id"), file.str("mimeType"), Modifier.fillMaxWidth().testTag("claim-file-description-${file.str("id")}"))
                FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                TextButton(enabled = !locked, onClick = { download = file.str("id"); saver.launch("receipt") }) { Text(stringResource(R.string.claim_copy_25)) }
                if (shownView != "finance" && current.obj("capabilities").flag("edit")) TextButton(enabled = !locked, onClick = { attachmentId = file.str("id"); receiptIndex = current.obj("draft").arr("receipts").indexOfFirst { r -> r.jsonObject.arr("attachmentIds").any { it.jsonPrimitive.content == file.str("id") } }.coerceAtLeast(0) }, modifier = Modifier.testTag("claim-select-attachment-${file.str("id")}")) { Text(stringResource(R.string.claim_copy_32)) }
                }
            } }
            if (shownView != "finance" && current.obj("capabilities").flag("edit")) {
                if (editVersion == null && uploadToken.isEmpty() && attachmentId.isEmpty()) OutlinedButton(enabled = !locked && !loading, onClick = {
                    val draft = current.obj("draft")
                    if (draft["mileage"] is JsonObject) { mileageEditor = ClaimMileageEditorState(draft); receiptEditor = null }
                    else { receiptEditor = ClaimReceiptEditorState(draft, current.str("currency")); mileageEditor = null }
                    editVersion = current.num("version")
                }) { Text(stringResource(R.string.claim_edit_0)) }
                if (editVersion != null && mileageEditor != null) ClaimMileageEditor(mileageEditor!!.draft, busy || pending != null || loading, cancel = { editVersion = null; mileageEditor = null }, save = { draft -> command("draft.edit", buildJsonObject { put("id", selected); put("version", editVersion!!); put("draft", draft) }) { editVersion = null; mileageEditor = null } }, editorState = mileageEditor)
                if (editVersion != null && receiptEditor != null) ClaimDraftEditor(receiptEditor!!.draft, receiptEditor!!.currency, busy || pending != null || loading,
                    attachments = current.arr("attachments").map { it.jsonObject }, readReceipt = { id -> model.claimDownload(ticket, company, selected, id) },
                    cancel = { editVersion = null; receiptEditor = null }, save = { draft -> command("draft.edit", buildJsonObject { put("id", selected); put("version", editVersion!!); put("draft", draft) }) { editVersion = null; receiptEditor = null; receiptIndex = 0 } }, editorState = receiptEditor)
                if (editVersion == null) {
                if (recoveryUnavailable) Text(stringResource(R.string.claim_recovery_unavailable), color = MaterialTheme.colorScheme.error)
                if (unlinkedUploads.isNotEmpty() && !staged) {
                    Text(stringResource(R.string.claim_recovery_heading), style = MaterialTheme.typography.titleSmall)
                    unlinkedUploads.forEach { upload ->
                        val id = upload.str("uploadToken")
                        val locale = context.resources.configuration.locales[0] ?: Locale.getDefault()
                        val date = java.text.DateFormat.getDateTimeInstance(java.text.DateFormat.MEDIUM, java.text.DateFormat.SHORT, locale).format(java.util.Date(upload["createdAt"]!!.jsonPrimitive.long))
                        OutlinedButton(enabled = !locked && !loading, onClick = { uploadToken = id }, modifier = Modifier.fillMaxWidth().testTag("claim-recover-$id")) {
                            Text(stringResource(R.string.claim_recover_file, upload.str("mimeType"), upload.num("bytes"), date))
                        }
                        if (current.obj("capabilities").flag("discardUpload")) OutlinedButton(enabled = !locked && !loading, onClick = { discardUploadToken = id }, modifier = Modifier.testTag("claim-discard-upload-$id")) { Text(stringResource(R.string.claim_discard_upload)) }
                    }
                }
                if (current.obj("draft")["mileage"] !is JsonObject) OutlinedButton(enabled = !locked && !staged && !recoveryUnavailable && unlinkedUploads.isEmpty(), onClick = { picker.launch(arrayOf("application/pdf", "image/png", "image/jpeg")) }) { Text(stringResource(R.string.claim_copy_16)) }
                if (staged) Text(stringResource(R.string.claim_copy_33), style = MaterialTheme.typography.bodySmall)
                if (uploadToken.isNotEmpty()) Button(enabled = !locked, onClick = { command("attachment.add", buildJsonObject { put("id", selected); put("version", current.num("version")); put("uploadToken", uploadToken) }) { uploadToken = ""; attachmentId = it.str("attachmentId") } }) { Text(stringResource(R.string.claim_copy_46)) }
                if (uploadToken.isNotEmpty() && current.obj("capabilities").flag("discardUpload")) OutlinedButton(enabled = !locked && !loading, onClick = { discardUploadToken = uploadToken }, modifier = Modifier.testTag("claim-discard-staged-upload")) { Text(stringResource(R.string.claim_discard_upload)) }
                if (attachmentId.isNotEmpty()) {
                    Text(stringResource(R.string.claim_edit_10))
                    if (claimAttachmentLinked(current.obj("draft"), attachmentId)) {
                        OutlinedButton(enabled = !locked && !loading, onClick = { unlinkAttachment = true }, modifier = Modifier.testTag("claim-unlink-file")) { Text(stringResource(R.string.claim_unlink_file)) }
                        TextButton(enabled = !locked && !loading, onClick = { attachmentId = "" }, modifier = Modifier.testTag("claim-clear-linked-selection")) { Text(stringResource(R.string.cancel)) }
                    } else {
                        OutlinedButton(enabled = !locked, onClick = { discardAttachment = true }, modifier = Modifier.testTag("claim-discard-unlinked")) { Text(stringResource(R.string.claim_discard_attachment)) }
                    }
                    current.obj("draft").arr("receipts").forEachIndexed { index, entry ->
                        val row = entry.jsonObject
                        FilterChip(selected = receiptIndex == index, onClick = { receiptIndex = index }, enabled = !locked && !loading,
                            label = { Text(stringResource(R.string.claim_edit_4, index + 1) + " · " + row.str("merchant")) })
                    }
                    Button(enabled = !locked && !loading, onClick = {
                        val updated = linkClaimReceipt(current.obj("draft"), receiptIndex, attachmentId)
                        if (updated == null) { error = "RECEIPT_ATTACHMENT_DUPLICATE"; return@Button }
                        command("draft.edit", buildJsonObject { put("id", selected); put("version", current.num("version")); put("draft", updated) }) { attachmentId = "" }
                    }) { Text(stringResource(R.string.claim_copy_17)) }
                }
                if (hasDuplicate) {
                    Text(stringResource(R.string.claim_duplicate_0), color = MaterialTheme.colorScheme.error)
                    OutlinedTextField(duplicateReason, { duplicateReason = it.take(300) }, label = { Text(stringResource(R.string.claim_duplicate_1)) }, enabled = !locked, modifier = Modifier.fillMaxWidth())
                    Button(enabled = !locked && duplicateReason.trim().length >= 5 && duplicateReason.trim() != current.obj("draft").str("duplicateAcknowledgment"), onClick = {
                        val draft = JsonObject(current.obj("draft") + ("duplicateAcknowledgment" to JsonPrimitive(duplicateReason.trim())))
                        command("draft.edit", buildJsonObject { put("id", selected); put("version", current.num("version")); put("draft", draft) })
                    }) { Text(stringResource(R.string.claim_duplicate_2)) }
                }
                if (current.obj("capabilities").flag("submit")) Button(enabled = !locked && !recoveryUnavailable && unlinkedUploads.isEmpty() && uploadToken.isEmpty() && attachmentId.isEmpty() && (!hasDuplicate || (duplicateReason.trim().length >= 5 && duplicateReason.trim() == current.obj("draft").str("duplicateAcknowledgment"))), onClick = {
                    val policy = categories.firstOrNull { it.str("category") == current.str("category") }
                    if (policy?.obj("definition")?.flag("receiptRequired") == true && current.obj("draft").arr("receipts").any { it.jsonObject.arr("attachmentIds").isEmpty() }) error = "RECEIPT_ATTACHMENT_REQUIRED"
                    else command("submit", buildJsonObject { put("id", selected); put("version", current.num("version")) })
                }) { Text(stringResource(R.string.claim_copy_18)) }
                }
            }
            if (shownView != "finance" && current.obj("capabilities").flag("edit") && !current.obj("capabilities").flag("submit") && !current.obj("capabilities").flag("refreshPolicy")) Text(stringResource(R.string.claim_error_4), color = MaterialTheme.colorScheme.error)
            if (shownView != "finance" && current.obj("capabilities").flag("discardDraft") && editVersion == null) {
                ClaimDraftWithdrawalControls(selected, locked, loading, recoveryUnavailable, unlinkedUploads.size, staged, withdrawReason, { withdrawReason = it }) { reason ->
                    command("draft.discard", buildJsonObject { put("id", selected); put("version", current.num("version")); put("reason", reason) }) { withdrawReason = "" }
                }
            }
            if (shownView != "finance" && current.obj("capabilities").flag("refreshPolicy") && editVersion == null) OutlinedButton(enabled = !locked && !loading && !recoveryUnavailable && unlinkedUploads.isEmpty() && !staged, onClick = { command("draft.refresh", buildJsonObject { put("id",selected); put("version",current.num("version")) }) }) { Text(stringResource(R.string.claim_mileage_9)) }
            if (shownView != "finance" && current.obj("capabilities").flag("review")) {
                OutlinedTextField(reason, { reason = it.take(500) }, label = { Text(stringResource(R.string.claim_copy_21)) }, enabled = !locked)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Button(enabled = !locked && reason.isNotBlank(), onClick = { command("decide", buildJsonObject { put("id", selected); put("version", current.num("version")); put("decision", "approve"); put("reason", reason.trim()) }) }) { Text(stringResource(R.string.claim_copy_19)) }
                    OutlinedButton(enabled = !locked && reason.isNotBlank(), onClick = { command("decide", buildJsonObject { put("id", selected); put("version", current.num("version")); put("decision", "reject"); put("reason", reason.trim()) }) }) { Text(stringResource(R.string.claim_copy_20)) }
                }
            }
        } } }
    }
}
