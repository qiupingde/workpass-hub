package com.workpasshub.android.ui.profile

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.workpasshub.android.R
import com.workpasshub.android.ui.WorkPassViewModel
import com.workpasshub.android.ui.payroll.PayrollDateDisplay

@OptIn(ExperimentalMaterial3Api::class)
@Composable fun WorkHistoryScreen(model: WorkPassViewModel) {
    val state by model.workHistoryController.state.collectAsStateWithLifecycle()
    val current = state ?: return; val controller = model.workHistoryController
    BackHandler { controller.clear() }
    Scaffold(topBar = { TopAppBar(title = { Text(stringResource(R.string.work_history_title)) }, navigationIcon = {
        TextButton(onClick = controller::clear) { Text(stringResource(R.string.back)) }
    }, actions = { TextButton(onClick = { controller.refresh() }, enabled = !current.loading) { Text(stringResource(R.string.refresh)) } }) }) { padding ->
        LazyColumn(Modifier.padding(padding).fillMaxSize().testTag("work-history-list"), contentPadding = PaddingValues(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            item { Text(stringResource(R.string.work_history_intro), style = MaterialTheme.typography.bodyMedium) }
            if (current.loading) item { LinearProgressIndicator(Modifier.fillMaxWidth()) }
            if (current.error) item { Text(stringResource(R.string.work_history_error)); TextButton(onClick = { controller.refresh() }) { Text(stringResource(R.string.retry)) } }
            if (current.loaded && current.items.isEmpty()) item { Text(stringResource(R.string.work_history_empty)) }
            items(current.items, key = { it.id }) { row ->
                Card(Modifier.fillMaxWidth()) { Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(row.title, style = MaterialTheme.typography.titleMedium)
                    Text(row.issuer.ifBlank { stringResource(R.string.work_history_unknown) }, style = MaterialTheme.typography.bodyLarge)
                    val start = PayrollDateDisplay.date(row.startOn) ?: stringResource(R.string.work_history_unknown)
                    val end = PayrollDateDisplay.date(row.endOn) ?: stringResource(R.string.work_history_unknown)
                    Text(stringResource(R.string.work_history_dates, start, end), style = MaterialTheme.typography.bodyMedium)
                } }
            }
            if (current.cursor != null) item { TextButton(onClick = { controller.refresh(more = true) }, enabled = !current.loading) { Text(stringResource(R.string.load_more)) } }
        }
    }
}
