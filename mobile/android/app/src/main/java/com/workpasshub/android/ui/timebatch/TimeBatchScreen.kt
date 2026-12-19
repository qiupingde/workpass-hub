package com.workpasshub.android.ui.timebatch

import com.workpasshub.android.R
import com.workpasshub.android.i18n.inlineText

import android.app.DatePickerDialog
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.workpasshub.android.data.timebatch.*
import com.workpasshub.android.ui.*
import java.time.LocalDate

@Composable fun TimeBatchScreen(model:WorkPassViewModel){
    val controller=model.batchController
    val state=controller.state.collectAsStateWithLifecycle().value ?: return
    val back={when{state.templateEditor!=null||state.overrideItem!=null->controller.closeEditor();state.target!=null->controller.closeTarget();state.batch!=null||state.selecting->controller.list();else->controller.clear()}}
    BackHandler(enabled=!state.loading,onBack=back)
    if(state.error!=null)AlertDialog(onDismissRequest=controller::dismiss,title={Text(inlineText(R.string.inline_request_not_completed_6d8b7477))},text={Text(batchLabel(state.error))},confirmButton={TextButton(onClick=controller::dismiss){Text(inlineText(R.string.inline_ok_3215dae8))}})
    state.lastUnit?.let { result ->AlertDialog(onDismissRequest=controller::dismiss,title={Text(batchLabel(result.outcome))},text={Column(Modifier.heightIn(max=420.dp).verticalScroll(rememberScrollState())) {Text(inlineText(R.string.inline_saved_or_submitted_targets_9618d3ec)+result.items.size);result.issues.forEach{Text(it.message)};com.workpasshub.android.ui.worklimit.LimitWarnings(result.workLimitWarnings);Text(inlineText(R.string.inline_a_unit_is_atomic_other_units_keep_their_ow_45c595fe))}},confirmButton={TextButton(onClick=controller::dismiss){Text(inlineText(R.string.inline_ok_3215dae8))}}) }
    Surface(Modifier.fillMaxSize()) {Column(Modifier.safeDrawingPadding()){
        Row(Modifier.fillMaxWidth().padding(horizontal=12.dp),horizontalArrangement=Arrangement.SpaceBetween){
            TextButton(onClick=back,enabled=!state.loading){Text(inlineText(R.string.inline_back_5db5cac5))}
            TextButton(onClick={state.batch?.let{controller.detail(it.id)} ?: controller.list()},enabled=!state.loading&&!state.selecting&&state.templateEditor==null&&state.overrideItem==null){Text(inlineText(R.string.inline_refresh_cba212b1))}
        }
        Column(Modifier.padding(horizontal=20.dp)){Text(inlineText(R.string.inline_bulk_timesheets_c8697a0b),style=MaterialTheme.typography.headlineSmall);Text(state.companyName)}
        if(state.loading)LinearProgressIndicator(Modifier.fillMaxWidth().testTag("batch-loading"))
        if(state.pending!=null)Column(Modifier.padding(12.dp)){Notice(batchLabel("batch_unknown_outcome"));Button(onClick=controller::recover,enabled=!state.loading&&state.configuration?.canCreate==true,modifier=Modifier.testTag("batch-recover")){Text(inlineText(R.string.inline_check_recover_original_request_10b10e4b))}}
        Box(Modifier.weight(1f)){when{
            state.templateEditor!=null||state.overrideItem!=null->BatchInputScreen(state,controller)
            state.target!=null->BatchTargetScreen(state,controller,model)
            state.batch!=null->BatchDetailScreen(state,controller)
            state.selecting->BatchSelectionScreen(state,controller)
            else->BatchListScreen(state,controller)
        }}
    }}
}

@Composable private fun BatchListScreen(s:BatchViewState,c:TimeBatchController){
    LazyColumn(Modifier.testTag("batch-list"),contentPadding=PaddingValues(20.dp),verticalArrangement=Arrangement.spacedBy(14.dp)){
        item {Notice(inlineText(R.string.inline_server_input_drafts_are_separate_from_crea_41830257))}
        if(s.configuration?.canCreate==true)item {Button(onClick=c::createScreen,enabled=!s.loading&&s.pending==null,modifier=Modifier.fillMaxWidth().testTag("batch-create-start")){Text(inlineText(R.string.inline_new_batch_6389103b))}}
        item {Row(Modifier.horizontalScroll(rememberScrollState()),horizontalArrangement=Arrangement.spacedBy(6.dp)){listOf("","draft","ready","partial","completed","cancelled").forEach {status->FilterChip(s.listStatus==status,{c.list(status=status)},label={Text(if(status.isEmpty())inlineText(R.string.inline_all_eae0ae1b)else batchLabel(status))},enabled=!s.loading)}}}
        if(s.batches.items.isEmpty())item{WorkspaceEmptyCard(inlineText(R.string.inline_no_server_batches_b156eb22))}
        items(s.batches.items,key={it.id}){batch->Card(Modifier.fillMaxWidth()){Column(Modifier.padding(14.dp),verticalArrangement=Arrangement.spacedBy(8.dp)){Text("${batch.siteName} · ${batch.date}");Text(batchLabel(batch.status));Text(inlineText(R.string.inline_selected_saved_submitted_773e9888)+"${batch.selectedCount} / ${batch.savedCount} / ${batch.submittedCount}");TextButton(onClick={c.detail(batch.id)},enabled=!s.loading,modifier=Modifier.testTag("batch-open-${batch.id}")){Text(inlineText(R.string.inline_open_server_batch_7991dbc0))}}}}
        item{BatchPager(s.batches.page,s.batches.pageSize,s.batches.total,s.loading){c.list(it)}}
    }
}

@Composable private fun BatchSelectionScreen(s:BatchViewState,c:TimeBatchController){
    val context=LocalContext.current
    var search by remember(s.siteId,s.date){mutableStateOf(s.search)}
    LazyColumn(Modifier.testTag("batch-selection"),contentPadding=PaddingValues(20.dp),verticalArrangement=Arrangement.spacedBy(14.dp)){
        item {Notice(inlineText(R.string.inline_one_site_and_one_natural_date_changing_sit_908da0d8))
            OutlinedButton(onClick={val date=LocalDate.parse(s.date);DatePickerDialog(context,{_,y,m,d->c.date(LocalDate.of(y,m+1,d).toString())},date.year,date.monthValue-1,date.dayOfMonth).show()},enabled=!s.loading,modifier=Modifier.testTag("batch-date")){Text(s.date)}
        }
        item{Text(inlineText(R.string.inline_authorized_sites_614add3b),style=MaterialTheme.typography.titleMedium)}
        items(s.sites.items,key={it.id}){site->FilterChip(s.siteId==site.id,{c.site(site.id)},label={Text(site.name)},enabled=!s.loading,modifier=Modifier.testTag("batch-site-${site.id}"))}
        item{BatchPager(s.sites.page,s.sites.pageSize,s.sites.total,s.loading,"sites",c::sitesPage)}
        if(s.siteId.isNotBlank()){
            item{OutlinedTextField(search,{search=it},label={Text(inlineText(R.string.inline_search_people_766fe289))},modifier=Modifier.fillMaxWidth().testTag("batch-search"));TextButton(onClick={c.search(search.trim())},enabled=!s.loading){Text(inlineText(R.string.inline_apply_search_and_reset_selection_3283b84d))}
                Text(inlineText(R.string.inline_matching_selected_3b9a8f18)+"${s.people.total} / ${s.selection.count(s.people.total)}",modifier=Modifier.testTag("batch-selected-count"))
                Row(horizontalArrangement=Arrangement.spacedBy(8.dp)){OutlinedButton(onClick={c.selectAll(true)},enabled=!s.loading&&s.people.total>0,modifier=Modifier.testTag("batch-select-all")){Text(inlineText(R.string.inline_select_all_matches_1ed16b31))};TextButton(onClick={c.selectAll(false)},enabled=!s.loading){Text(inlineText(R.string.inline_clear_684270d6))}}
                if(s.selection.allMatching)Notice(inlineText(R.string.inline_all_matching_pages_are_selected_unchecked_da5fb641))
            }
            items(s.people.items,key={it.id}){person->Card(Modifier.fillMaxWidth()){Row(Modifier.padding(10.dp)){Checkbox(s.selection.contains(person.id),{c.selectPerson(person.id)},enabled=!s.loading,modifier=Modifier.testTag("batch-person-${person.id}"));Column{Text("${person.name} · ${person.personCode}");Text(person.personnelStatus,style=MaterialTheme.typography.bodySmall)}}}}
            item{BatchPager(s.people.page,s.people.pageSize,s.people.total,s.loading,"people",c::people)}
            item{Button(onClick=c::create,enabled=!s.loading&&s.pending==null&&s.selection.count(s.people.total)>0,modifier=Modifier.fillMaxWidth().testTag("batch-save-selection")){Text(inlineText(R.string.inline_fix_selection_and_save_empty_input_draft_88eb5be5))}}
        }
    }
}

@Composable internal fun BatchPager(page:Int,size:Int,total:Int,busy:Boolean,prefix:String="items",change:(Int)->Unit){
    Row(Modifier.fillMaxWidth(),horizontalArrangement=Arrangement.SpaceBetween){TextButton(onClick={change(page-1)},enabled=!busy&&page>1,modifier=Modifier.testTag("batch-$prefix-previous")){Text(inlineText(R.string.inline_previous_3438eb72))};Text("$page / ${maxOf(1,(total+size.coerceAtLeast(1)-1)/size.coerceAtLeast(1))} · $total",Modifier.padding(top=12.dp));TextButton(onClick={change(page+1)},enabled=!busy&&page*size<total,modifier=Modifier.testTag("batch-$prefix-next")){Text(inlineText(R.string.inline_next_f9809aea))}}
}
