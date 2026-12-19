package com.workpasshub.android.ui

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.workpasshub.android.R
import com.workpasshub.android.data.ReceiptCandidates
import com.workpasshub.android.data.recognizeClaimReceipt
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.*

@Composable internal fun ClaimReceiptOcr(
    attachments: List<JsonObject>, currency: String, busy: Boolean,
    read: suspend (String) -> ByteArray, apply: (String, String) -> Unit,
) {
    val images = attachments.filter { file ->
        (file["state"] as? JsonPrimitive)?.contentOrNull == "active" &&
        (file["mimeType"] as? JsonPrimitive)?.contentOrNull in listOf("image/png", "image/jpeg")
    }
    if (images.isEmpty()) return
    var result by remember { mutableStateOf<ReceiptCandidates?>(null) }
    var loading by remember { mutableStateOf(false) }
    var failed by remember { mutableStateOf(false) }
    var job by remember { mutableStateOf<Job?>(null) }
    var generation by remember { mutableIntStateOf(0) }
    val scope = rememberCoroutineScope()
    DisposableEffect(Unit) { onDispose { job?.cancel() } }
    LaunchedEffect(busy) { if (busy) { generation++; job?.cancel(); job = null; loading = false } }
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(stringResource(R.string.claim_ocr_explain), style = MaterialTheme.typography.bodySmall)
        images.forEachIndexed { index, image ->
            val id = image["id"]!!.jsonPrimitive.content
            OutlinedButton(enabled = !busy && !loading, onClick = {
                result = null; failed = false; loading = true
                val currentGeneration = ++generation
                job = scope.launch {
                    try { result = withTimeout(120_000) { recognizeClaimReceipt(read(id)) } }
                    catch (_: TimeoutCancellationException) { if (generation == currentGeneration) failed = true }
                    catch (e: CancellationException) { throw e }
                    catch (_: Exception) { if (generation == currentGeneration) failed = true }
                    finally { if (generation == currentGeneration) { loading = false; job = null } }
                }
            }) { Text(stringResource(R.string.claim_ocr_read) + if (images.size > 1) " ${index + 1}" else "") }
        }
        if (loading) Row {
            Text(stringResource(R.string.claim_ocr_reading))
            TextButton(onClick = { generation++; job?.cancel(); job = null; loading = false }) { Text(stringResource(R.string.claim_ocr_cancel)) }
        }
        if (failed) Text(stringResource(R.string.claim_ocr_error), color = MaterialTheme.colorScheme.error)
        result?.let { candidates ->
            val totals = candidates.totals.filter { it.currency == null || it.currency == currency }
            if (candidates.dates.isEmpty() && candidates.numbers.isEmpty() && totals.isEmpty()) Text(stringResource(R.string.claim_ocr_empty))
            candidates.dates.forEach { value -> OutlinedButton(enabled = !busy, onClick = { apply("date", value) }) { Text(stringResource(R.string.claim_ocr_date) + ": " + value) } }
            candidates.numbers.forEach { value -> OutlinedButton(enabled = !busy, onClick = { apply("number", value) }) { Text(stringResource(R.string.claim_ocr_number) + ": " + value) } }
            totals.forEach { value -> OutlinedButton(enabled = !busy, onClick = { apply("amount", value.amount) }) { Text(stringResource(R.string.claim_ocr_total) + ": " + (value.currency?.plus(" ") ?: "") + value.amount) } }
        }
    }
}
