package com.workpasshub.android.ui.profile

import android.app.DatePickerDialog
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.workpasshub.android.R
import com.workpasshub.android.data.profile.FamilyCorrectionFields
import com.workpasshub.android.ui.payroll.PayrollDateDisplay
import java.time.LocalDate

@Composable internal fun FamilyEditDialog(controller: FamilyController, draft: FamilyEditDraft, notice: String?) {
    val context = LocalContext.current
    val close = { if (draft.changed()) draft.confirmDiscard = true else controller.closeEdit() }
    val fields = FamilyCorrectionFields(draft.name.trim(), draft.relation, draft.birthDate.takeIf { it.isNotBlank() })
    val valid = runCatching { fields.validate() }.isSuccess && draft.reason.trim().length in 1..500 &&
        (fields.name != draft.row.name || fields.relation != draft.row.relation || fields.birthDate != draft.row.birthDate)
    AlertDialog(onDismissRequest = close, modifier = Modifier.testTag("family-write-dialog"), title = { Text(stringResource(R.string.family_write_apply)) }, text = {
        Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedTextField(draft.name, { draft.name = it }, label = { Text(stringResource(R.string.family_write_name)) }, modifier = Modifier.fillMaxWidth().testTag("family-write-name"), singleLine = true)
            Text(stringResource(R.string.family_write_relation), style = MaterialTheme.typography.titleSmall)
            listOf("spouse" to R.string.family_spouse, "child" to R.string.family_child, "parent" to R.string.family_parent, "other" to R.string.family_other).forEach { (value, label) ->
                Row { RadioButton(selected = draft.relation == value, onClick = { draft.relation = value }); Text(stringResource(label), modifier = Modifier.padding(top = 12.dp)) }
            }
            TextButton(onClick = {
                val date = runCatching { LocalDate.parse(draft.birthDate) }.getOrDefault(LocalDate.now())
                DatePickerDialog(context, { _, year, month, day -> draft.birthDate = LocalDate.of(year, month + 1, day).toString() }, date.year, date.monthValue - 1, date.dayOfMonth).show()
            }, modifier = Modifier.testTag("family-write-date")) { Text(draft.birthDate.takeIf { it.isNotBlank() }?.let { PayrollDateDisplay.date(it) } ?: stringResource(R.string.family_write_date)) }
            if (draft.birthDate.isNotBlank()) TextButton(onClick = { draft.birthDate = "" }) { Text(stringResource(R.string.family_write_clear_date)) }
            OutlinedTextField(draft.reason, { draft.reason = it }, label = { Text(stringResource(R.string.contact_reason)) }, modifier = Modifier.fillMaxWidth().testTag("family-write-reason"))
            if (notice == "storage") Text(stringResource(R.string.family_write_storage), color = MaterialTheme.colorScheme.error)
        }
    }, confirmButton = { TextButton(onClick = { controller.submitDraft(draft) }, enabled = valid, modifier = Modifier.testTag("family-write-submit")) { Text(stringResource(R.string.submit)) } }, dismissButton = { TextButton(onClick = close) { Text(stringResource(R.string.cancel)) } })
    if (draft.confirmDiscard) FamilyDiscardDialog(onKeep = { draft.confirmDiscard = false }, onDiscard = controller::closeEdit)
}

@Composable internal fun FamilyCancelDialog(controller: FamilyController, draft: FamilyCancelDraft, notice: String?) {
    val close = { if (draft.reason.isNotEmpty()) draft.confirmDiscard = true else controller.closeCancel() }
    AlertDialog(onDismissRequest = close, title = { Text(stringResource(R.string.contact_cancel_request)) }, text = {
        Column { OutlinedTextField(draft.reason, { draft.reason = it }, label = { Text(stringResource(R.string.contact_cancel_reason)) }, modifier = Modifier.fillMaxWidth().testTag("family-write-cancel-reason")); if (notice == "storage") Text(stringResource(R.string.family_write_storage)) }
    }, confirmButton = { TextButton(onClick = { controller.cancelCorrection(draft) }, enabled = draft.reason.trim().length in 1..500, modifier = Modifier.testTag("family-write-cancel-submit")) { Text(stringResource(R.string.contact_cancel_request)) } }, dismissButton = { TextButton(onClick = close) { Text(stringResource(R.string.cancel)) } })
    if (draft.confirmDiscard) FamilyDiscardDialog(onKeep = { draft.confirmDiscard = false }, onDiscard = controller::closeCancel)
}

@Composable private fun FamilyDiscardDialog(onKeep: () -> Unit, onDiscard: () -> Unit) {
    AlertDialog(onDismissRequest = onKeep, title = { Text(stringResource(R.string.contact_unsaved_title)) }, text = { Text(stringResource(R.string.contact_unsaved_message)) }, confirmButton = { TextButton(onClick = onDiscard, modifier = Modifier.testTag("family-write-discard")) { Text(stringResource(R.string.contact_unsaved_discard)) } }, dismissButton = { TextButton(onClick = onKeep) { Text(stringResource(R.string.contact_unsaved_keep)) } })
}
