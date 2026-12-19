package com.workpasshub.android.ui

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.workpasshub.android.R

@Composable internal fun CompanyAccountSettings(state: WorkPassState, model: WorkPassViewModel) {
    var open by remember { mutableStateOf(false) }
    var joining by remember { mutableStateOf(false) }
    var search by remember { mutableStateOf("") }
    val boot = state.boot ?: return
    OutlinedButton(onClick = { search = ""; open = true }, enabled = !state.busy, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("company-account-settings")) { Text(stringResource(R.string.company_accounts)) }
    if (open) AlertDialog(onDismissRequest = { open = false }, title = { Text(stringResource(R.string.company_accounts)) }, text = {
        Column(Modifier.heightIn(max = 420.dp).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text(stringResource(R.string.company_access_hint), style = MaterialTheme.typography.bodyMedium)
            if (boot.companies.size > 1) OutlinedTextField(search, { search = it }, singleLine = true, label = { Text(stringResource(R.string.company_search)) }, modifier = Modifier.fillMaxWidth())
            boot.companies.filter { it.name.contains(search, ignoreCase = true) }.forEach { company ->
                TextButton(onClick = { open = false; model.switchCompany(company.id) }, enabled = !state.busy, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
                    Text(company.name, modifier = Modifier.weight(1f))
                    if (boot.company?.id == company.id) Text("✓")
                }
            }
            HorizontalDivider()
            TextButton(onClick = { joining = true; open = false }, modifier = Modifier.testTag("company-join-other")) { Text(stringResource(R.string.join_other_company)) }
        }
    }, confirmButton = { TextButton(onClick = { open = false }) { Text(stringResource(R.string.cancel)) } })
    if (joining) AlertDialog(onDismissRequest = { joining = false }, title = { Text(stringResource(R.string.join_company_confirm)) }, text = { Text(stringResource(R.string.join_company_help)) }, confirmButton = {
        TextButton(onClick = { joining = false; model.signOut(chooseOtherCompany = true) }, enabled = !state.busy) { Text(stringResource(R.string.join_other_company)) }
    }, dismissButton = { TextButton(onClick = { joining = false }) { Text(stringResource(R.string.cancel)) } })
}
