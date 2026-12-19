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

/** The password belongs to the employee account, including its other company memberships. */
@Composable internal fun OwnPasswordChange(busy: Boolean, change: (String, String, () -> Unit) -> Unit) {
    var open by remember { mutableStateOf(false) }
    var current by remember { mutableStateOf("") }
    var next by remember { mutableStateOf("") }
    var confirm by remember { mutableStateOf("") }
    fun clear() { current = ""; next = ""; confirm = ""; open = false }
    OutlinedButton(onClick = { open = true }, enabled = !busy, modifier = Modifier.fillMaxWidth().testTag("own-password-open")) {
        Text(stringResource(R.string.change_own_password))
    }
    if (open) AlertDialog(
        onDismissRequest = { if (!busy) clear() },
        title = { Text(stringResource(R.string.change_own_password)) },
        text = { Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(stringResource(R.string.own_password_help), style = MaterialTheme.typography.bodySmall)
            PasswordField(current, { current = it }, R.string.current_password, "own-password-current", busy)
            PasswordField(next, { next = it }, R.string.new_password, "own-password-new", busy)
            PasswordField(confirm, { confirm = it }, R.string.confirm_password, "own-password-confirm", busy)
            if (confirm.isNotEmpty() && confirm != next) Text(stringResource(R.string.password_mismatch), color = MaterialTheme.colorScheme.error)
        } },
        confirmButton = { TextButton(onClick = { change(current, next, ::clear) }, enabled = !busy && current.isNotBlank() && next.length in 12..128 && next == confirm && current != next, modifier = Modifier.testTag("own-password-submit")) { Text(stringResource(R.string.save_new_password)) } },
        dismissButton = { TextButton(onClick = ::clear, enabled = !busy) { Text(stringResource(R.string.cancel)) } },
    )
}
