package com.workpasshub.android.ui.profile

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.workpasshub.android.R
import com.workpasshub.android.data.profile.*
import com.workpasshub.android.ui.*
import kotlinx.serialization.json.*

@Composable private fun fieldLabel(key: String) = stringResource(when (key) {
    "phone" -> R.string.contact_phone; "homeCountryAddress" -> R.string.contact_home_address
    "singaporeAddress" -> R.string.contact_sg_address; "emergencyContactName" -> R.string.contact_emergency_name
    "emergencyContactRelationship" -> R.string.contact_emergency_relation; else -> R.string.contact_emergency_phone
})
private val keys = listOf("phone", "homeCountryAddress", "singaporeAddress", "emergencyContactName", "emergencyContactRelationship", "emergencyContactPhone")
private fun parseFields(value: String): Map<String, String>? = runCatching {
    val obj = Json.parseToJsonElement(value).jsonObject
    require(obj.keys.all { it in keys } && obj.isNotEmpty())
    obj.mapValues { (_, v) -> (v as JsonPrimitive).also { require(it.isString) }.content }
}.getOrNull()

@Composable fun ContactScreen(model: WorkPassViewModel) = ContactScreenContent(model.contactController)

@OptIn(ExperimentalMaterial3Api::class)
@Composable internal fun ContactScreenContent(controller: ContactController) {
    val s by controller.state.collectAsStateWithLifecycle()
    val state = s ?: return
    var discard by remember { mutableStateOf(false) }
    BackHandler { controller.clear() }
    Scaffold(topBar = { TopAppBar(title = { Text(stringResource(R.string.contact_title)) }, navigationIcon = {
        TextButton(onClick = controller::clear) { Text(stringResource(R.string.back)) }
    }, actions = { TextButton(onClick = { controller.refresh() }, enabled = !state.loading && !state.storageBlocked, modifier = Modifier.testTag("contact-refresh")) { Text(stringResource(R.string.refresh)) } }) }) { padding ->
        Column(Modifier.padding(padding).fillMaxSize().verticalScroll(rememberScrollState()).padding(20.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
            Text(stringResource(R.string.contact_intro), style = MaterialTheme.typography.bodyMedium)
            if (state.focusedId != null) {
                Text(stringResource(R.string.contact_focused_title), style = MaterialTheme.typography.titleSmall)
                TextButton(onClick = controller::showAll, enabled = !state.loading && !state.storageBlocked, modifier = Modifier.testTag("contact-show-all")) { Text(stringResource(R.string.contact_all_requests)) }
            }
            if (state.loading) LinearProgressIndicator(Modifier.fillMaxWidth())
            state.error?.let { Notice(stringResource(if (state.storageBlocked) R.string.contact_storage_blocked else if (it == "storage") R.string.contact_storage_failed else if (it == "uncertain") R.string.contact_uncertain else R.string.contact_read_failed)) }
            if (state.pending != null) Card { Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(stringResource(R.string.contact_uncertain))
                Button(onClick = controller::retry, enabled = !state.loading, modifier = Modifier.testTag("contact-retry")) { Text(stringResource(R.string.contact_retry)) }
                TextButton(onClick = { discard = true }, enabled = !state.loading && state.profile != null) { Text(stringResource(R.string.contact_discard)) }
            } }
            state.profile?.let { profile ->
                Card { Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    profile.fields().forEach { (key, value) -> KeyValue(fieldLabel(key), value.ifBlank { stringResource(R.string.contact_no_value) }) }
                } }
                if (state.focusedId == null) Button(onClick = controller::startEdit, enabled = !state.loading && state.pending == null && state.items.none { it.status == "pending" }, modifier = Modifier.fillMaxWidth().testTag("contact-edit")) { Text(stringResource(R.string.contact_edit)) }
            }
            Text(stringResource(R.string.contact_history), style = MaterialTheme.typography.titleLarge)
            if (state.profile != null && state.items.isEmpty() && !state.loading) Text(stringResource(if (state.focusedId != null) R.string.contact_focused_unavailable else R.string.contact_empty))
            state.items.forEach { row ->
                val before = parseFields(row.beforeJson); val after = parseFields(row.changesJson)
                Card(Modifier.fillMaxWidth().testTag("contact-request-${row.id}")) { Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    StatusBadge(row.status)
                    Text(row.reason, style = MaterialTheme.typography.bodyMedium)
                    if (before != null && after != null && before.keys == after.keys) after.forEach { (key, value) ->
                        Text(fieldLabel(key), style = MaterialTheme.typography.titleSmall)
                        KeyValue(stringResource(R.string.contact_original), before[key].orEmpty().ifBlank { stringResource(R.string.contact_no_value) })
                        KeyValue(stringResource(R.string.contact_proposed), value.ifEmpty { stringResource(R.string.contact_will_clear) })
                    } else Text(stringResource(R.string.contact_read_failed))
                    row.reviewReason?.let { KeyValue(stringResource(R.string.contact_review_note), it) }
                    if (row.status == "pending") TextButton(onClick = { controller.startCancel(row) }, enabled = !state.loading && state.pending == null, modifier = Modifier.testTag("contact-cancel")) { Text(stringResource(R.string.contact_cancel_request)) }
                } }
            }
            if (state.cursor != null) TextButton(onClick = { controller.refresh(more = true) }, enabled = !state.loading) { Text(stringResource(R.string.load_more)) }
        }
    }
    controller.editDraft?.let { draft ->
        EditContactDialog(draft.profile, onClose = controller::closeEdit, onSubmit = { changes, reason -> controller.submit(changes, reason, draft.profile).also { if (it) controller.closeEdit() } }, retained = draft)
    }
    controller.cancelDraft?.let { draft ->
        CancelContactDialog(draft.row.id, onClose = controller::closeCancel, onSubmit = { reason -> controller.cancel(draft.row, reason).also { if (it) controller.closeCancel() } }, retained = draft)
    }
    if (discard) AlertDialog(onDismissRequest = { discard = false }, title = { Text(stringResource(R.string.contact_discard)) }, text = { Text(stringResource(R.string.contact_discard_warning)) }, confirmButton = { TextButton(onClick = { controller.discardAfterReview(); discard = false }) { Text(stringResource(R.string.contact_discard)) } }, dismissButton = { TextButton(onClick = { discard = false }) { Text(stringResource(R.string.cancel)) } })
}

// These drafts live only in the retained controller, never in saved state or preferences.
internal class ContactEditDraft(val profile: ContactProfile) {
    val initial = profile.fields()
    val values = mutableStateMapOf<String, String>().apply { putAll(initial) }
    var reason by mutableStateOf("")
    var confirmDiscard by mutableStateOf(false)
    var submitFailed by mutableStateOf(false)
}
internal class ContactCancelDraft(val row: ContactChange) {
    var reason by mutableStateOf("")
    var confirmDiscard by mutableStateOf(false)
    var submitFailed by mutableStateOf(false)
}

@Composable internal fun EditContactDialog(profile: ContactProfile, onClose: () -> Unit, onSubmit: (Map<String,String>, String) -> Boolean, retained: ContactEditDraft? = null) {
    val draft = retained ?: remember(profile.personVersion) { ContactEditDraft(profile) }
    val initial = draft.initial
    val values = draft.values
    val requestClose = { if (draft.reason.isNotEmpty() || values.any { (key, value) -> value != initial[key] }) draft.confirmDiscard = true else onClose() }
    val changes = values.filter { (k,v) -> v.trim() != initial[k] }
    val valid = changes.isNotEmpty() && changes.all { (k,v) -> validContactValue(k, v) } && draft.reason.trim().length in 1..500
    AlertDialog(onDismissRequest = requestClose, title = { Text(stringResource(R.string.contact_edit)) }, text = {
        Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(stringResource(R.string.contact_empty_explained), style = MaterialTheme.typography.bodySmall)
            keys.forEach { key ->
                val invalidPhone = isPhoneField(key) && key in changes && !isValidPhoneInput(values[key].orEmpty())
                OutlinedTextField(values[key].orEmpty(), { values[key] = it }, label = { Text(fieldLabel(key)) },
                    isError = invalidPhone, modifier = Modifier.fillMaxWidth().testTag("contact-field-$key"))
                if (invalidPhone) Text(stringResource(R.string.contact_phone_invalid),
                    color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall)
            }
            OutlinedTextField(draft.reason, { draft.reason = it }, label = { Text(stringResource(R.string.contact_reason)) }, modifier = Modifier.fillMaxWidth().testTag("contact-reason"))
        }
    }, confirmButton = { Column { if (draft.submitFailed) Text(stringResource(R.string.contact_submission_not_started), color = MaterialTheme.colorScheme.error, modifier = Modifier.testTag("contact-submit-failed")); TextButton(onClick = { draft.submitFailed = !onSubmit(changes, draft.reason) }, enabled = valid, modifier = Modifier.testTag("contact-submit")) { Text(stringResource(R.string.contact_submit)) } } }, dismissButton = { TextButton(onClick = requestClose, modifier = Modifier.testTag("contact-edit-close")) { Text(stringResource(R.string.cancel)) } })
    if (draft.confirmDiscard) ConfirmDiscardContact(onKeep = { draft.confirmDiscard = false }, onDiscard = onClose)
}

@Composable internal fun CancelContactDialog(requestId: String, onClose: () -> Unit, onSubmit: (String) -> Boolean, retained: ContactCancelDraft? = null) {
    // Standalone previews/tests can supply only an id; production passes the retained draft.
    var localReason by remember(requestId) { mutableStateOf("") }
    var localConfirm by remember(requestId) { mutableStateOf(false) }
    var localFailed by remember(requestId) { mutableStateOf(false) }
    val reason = retained?.reason ?: localReason
    val confirm = retained?.confirmDiscard ?: localConfirm
    val failed = retained?.submitFailed ?: localFailed
    val setReason: (String) -> Unit = { if (retained != null) retained.reason = it else localReason = it }
    val setConfirm: (Boolean) -> Unit = { if (retained != null) retained.confirmDiscard = it else localConfirm = it }
    val setFailed: (Boolean) -> Unit = { if (retained != null) retained.submitFailed = it else localFailed = it }
    val requestClose = { if (reason.isNotEmpty()) setConfirm(true) else onClose() }
    AlertDialog(onDismissRequest = requestClose, title = { Text(stringResource(R.string.contact_cancel_request)) }, text = {
        Column {
            if (failed) Text(stringResource(R.string.contact_submission_not_started), color = MaterialTheme.colorScheme.error, modifier = Modifier.testTag("contact-submit-failed"))
            OutlinedTextField(reason, setReason, label = { Text(stringResource(R.string.contact_cancel_reason)) }, modifier = Modifier.fillMaxWidth().testTag("contact-cancel-reason"))
        }
    }, confirmButton = { TextButton(onClick = { setFailed(!onSubmit(reason)) }, enabled = reason.isNotBlank() && reason.trim().length <= 500, modifier = Modifier.testTag("contact-cancel-confirm")) { Text(stringResource(R.string.contact_cancel_request)) } }, dismissButton = { TextButton(onClick = requestClose, modifier = Modifier.testTag("contact-cancel-close")) { Text(stringResource(R.string.cancel)) } })
    if (confirm) ConfirmDiscardContact(onKeep = { setConfirm(false) }, onDiscard = onClose)
}

@Composable private fun ConfirmDiscardContact(onKeep: () -> Unit, onDiscard: () -> Unit) {
    AlertDialog(onDismissRequest = onKeep, title = { Text(stringResource(R.string.contact_unsaved_title)) }, text = { Text(stringResource(R.string.contact_unsaved_message)) },
        confirmButton = { TextButton(onClick = onDiscard, modifier = Modifier.testTag("contact-unsaved-discard")) { Text(stringResource(R.string.contact_unsaved_discard)) } },
        dismissButton = { TextButton(onClick = onKeep, modifier = Modifier.testTag("contact-unsaved-keep")) { Text(stringResource(R.string.contact_unsaved_keep)) } })
}
