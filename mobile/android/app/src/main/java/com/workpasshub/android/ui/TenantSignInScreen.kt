package com.workpasshub.android.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.workpasshub.android.BuildConfig
import com.workpasshub.android.R

@Composable internal fun TenantSignInScreen(state: WorkPassState, model: WorkPassViewModel) {
    val login by model.tenantLogin.state.collectAsStateWithLifecycle()
    val company = login.selected
    var employeeNumber by rememberSaveable(company?.id) { mutableStateOf("") }
    var password by remember(company?.id, login.passwordChangeRequired) { mutableStateOf("") }
    var newPassword by remember(company?.id, login.passwordChangeRequired) { mutableStateOf("") }
    var confirmPassword by remember(company?.id, login.passwordChangeRequired) { mutableStateOf("") }
    val disabled = state.busy || state.loading
    fun submit() {
        if (!disabled && company != null && employeeNumber.isNotBlank() && password.isNotBlank()) {
            model.signInEmployee(company.id, employeeNumber, password)
        }
    }
    Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
        Column(Modifier.fillMaxSize().safeDrawingPadding().imePadding().verticalScroll(rememberScrollState()).padding(horizontal = 24.dp, vertical = 20.dp), verticalArrangement = Arrangement.spacedBy(18.dp)) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text(stringResource(R.string.app_name), style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
                if (company != null && !login.passwordChangeRequired) TextButton(onClick = { model.tenantLogin.select(null) }, enabled = !disabled, modifier = Modifier.testTag("login-change-company")) { Text(stringResource(R.string.company_change)) }
            }
            WorkspaceArtwork(R.drawable.workday_hero, Modifier.fillMaxWidth().height(108.dp).testTag("login-artwork"))
            Text(stringResource(if (login.passwordChangeRequired) R.string.first_password_title else R.string.tagline), style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.SemiBold)
            Text(stringResource(if (login.passwordChangeRequired) R.string.first_password_help else if (company != null) R.string.welcome_back_login else R.string.employee_login_subtitle), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            if (BuildConfig.DEFAULT_SERVER_URL.isBlank()) {
                Notice(stringResource(R.string.platform_unavailable))
            } else if (login.passwordChangeRequired) {
                PasswordField(password, { password = it }, R.string.initial_password, "login-current-password", disabled)
                PasswordField(newPassword, { newPassword = it }, R.string.new_password, "login-new-password", disabled)
                PasswordField(confirmPassword, { confirmPassword = it }, R.string.confirm_password, "login-confirm-password", disabled)
                if (confirmPassword.isNotEmpty() && newPassword != confirmPassword) Text(stringResource(R.string.password_mismatch), color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall)
                Button(onClick = { model.changeEmployeePassword(password, newPassword) }, enabled = !disabled && password.isNotBlank() && newPassword.length in 12..128 && newPassword == confirmPassword && password != newPassword, modifier = Modifier.fillMaxWidth().heightIn(min = 52.dp).testTag("login-change-password")) { Text(stringResource(R.string.save_new_password)) }
                TextButton(onClick = { model.signOut() }, enabled = !disabled) { Text(stringResource(R.string.sign_out)) }
            } else if (company == null) {
                OutlinedTextField(login.query, model.tenantLogin::search, label = { Text(stringResource(R.string.company_search)) }, placeholder = { Text(stringResource(R.string.company_search_hint)) }, leadingIcon = { Icon(Icons.Default.Search, null) }, modifier = Modifier.fillMaxWidth().testTag("login-company-search"), singleLine = true, enabled = !disabled)
                if (login.searching) LinearProgressIndicator(Modifier.fillMaxWidth())
                if (login.query.trim().length < 2) Text(stringResource(R.string.company_search_help), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                if (login.searchFailed) {
                    Text(stringResource(R.string.company_search_failed), color = MaterialTheme.colorScheme.error)
                    TextButton(onClick = { model.tenantLogin.search(login.query) }) { Text(stringResource(R.string.refresh)) }
                }
                if (login.searched && login.companies.isEmpty()) Text(stringResource(R.string.company_no_results), style = MaterialTheme.typography.bodyMedium)
                login.companies.forEach { item ->
                    OutlinedCard(onClick = { model.tenantLogin.select(item) }, modifier = Modifier.fillMaxWidth().testTag("login-company-${item.id}")) {
                        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(5.dp)) {
                            Text(item.name, style = MaterialTheme.typography.titleMedium)
                            if (item.code.isNotBlank()) Text(item.code, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                    }
                }
            } else {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(stringResource(R.string.company_selected), style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    Text(company.name, style = MaterialTheme.typography.titleMedium, color = MaterialTheme.colorScheme.primary, modifier = Modifier.weight(1f).testTag("login-selected-company"))
                }
                OutlinedTextField(employeeNumber, { employeeNumber = it.take(64) }, label = { Text(stringResource(R.string.employee_number)) }, singleLine = true, enabled = !disabled, keyboardOptions = KeyboardOptions(imeAction = ImeAction.Next), modifier = Modifier.fillMaxWidth().testTag("login-employee-number"))
                PasswordField(password, { password = it }, R.string.password, "login-password", disabled, ::submit)
                Button(onClick = ::submit, enabled = !disabled && employeeNumber.isNotBlank() && password.isNotBlank(), modifier = Modifier.fillMaxWidth().heightIn(min = 52.dp).testTag("login-submit")) {
                    if (disabled) CircularProgressIndicator(Modifier.size(20.dp), color = MaterialTheme.colorScheme.onPrimary, strokeWidth = 2.dp) else Text(stringResource(R.string.sign_in))
                }
                Text(stringResource(R.string.employee_login_help), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
            AppearanceSettings()
            LanguageSettings()
        }
    }
}

@Composable internal fun PasswordField(value: String, change: (String) -> Unit, label: Int, tag: String, disabled: Boolean, submit: (() -> Unit)? = null) {
    var visible by remember { mutableStateOf(false) }
    OutlinedTextField(value, { change(it.take(128)) }, label = { Text(stringResource(label)) }, singleLine = true, enabled = !disabled,
        visualTransformation = if (visible) VisualTransformation.None else PasswordVisualTransformation(),
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password, imeAction = if (submit != null) ImeAction.Done else ImeAction.Next), keyboardActions = KeyboardActions(onDone = { submit?.invoke() }),
        trailingIcon = { TextButton(onClick = { visible = !visible }) { Text(stringResource(if (visible) R.string.hide_password else R.string.show_password), style = MaterialTheme.typography.labelSmall) } },
        modifier = Modifier.fillMaxWidth().testTag(tag))
}
