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
import com.workpasshub.android.data.profile.OwnOrganization
import com.workpasshub.android.data.profile.OwnOrganizationUnit
import com.workpasshub.android.i18n.AppLanguageRuntime
import com.workpasshub.android.i18n.configuredText
import com.workpasshub.android.ui.KeyValue
import com.workpasshub.android.ui.WorkPassViewModel

@Composable internal fun OwnOrganizationDetails(data: OwnOrganization, languageTag: String = AppLanguageRuntime.currentTag()) {
    @Composable fun name(unit: OwnOrganizationUnit?): String {
        if (unit == null) return stringResource(R.string.own_organization_unassigned)
        val label = configuredText(unit.name, unit.nameTranslations, languageTag)
        return if (unit.active) label else "$label · ${stringResource(R.string.own_organization_inactive)}"
    }
    Column(Modifier.fillMaxWidth().testTag("own-organization-details"), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        KeyValue(stringResource(R.string.own_organization_department), name(data.department))
        KeyValue(stringResource(R.string.own_organization_position), name(data.position))
        val inactive = stringResource(R.string.own_organization_inactive)
        val groups = if (data.groups.isEmpty()) stringResource(R.string.own_organization_unassigned) else data.groups.joinToString(" · ") { configuredText(it.name, it.nameTranslations, languageTag) + if (it.active) "" else " ($inactive)" }
        KeyValue(stringResource(R.string.own_organization_groups), groups)
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable fun OwnOrganizationScreen(model: WorkPassViewModel) {
    val state by model.ownOrganizationController.state.collectAsStateWithLifecycle()
    val current = state ?: return
    val controller = model.ownOrganizationController
    BackHandler { controller.clear() }
    Scaffold(topBar = { TopAppBar(title = { Text(stringResource(R.string.own_organization_title)) }, navigationIcon = {
        TextButton(onClick = controller::clear) { Text(stringResource(R.string.back)) }
    }, actions = { TextButton(onClick = controller::refresh, enabled = !current.loading) { Text(stringResource(R.string.refresh)) } }) }) { padding ->
        Column(Modifier.padding(padding).fillMaxSize().verticalScroll(rememberScrollState()).padding(20.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
            if (current.loading) LinearProgressIndicator(Modifier.fillMaxWidth())
            if (current.error) {
                Text(stringResource(R.string.own_organization_error))
                TextButton(onClick = controller::refresh) { Text(stringResource(R.string.retry)) }
            }
            current.data?.let { data -> Card(Modifier.fillMaxWidth()) { Column(Modifier.padding(18.dp)) { OwnOrganizationDetails(data) } } }
        }
    }
}
