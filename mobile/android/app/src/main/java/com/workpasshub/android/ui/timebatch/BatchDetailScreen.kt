package com.workpasshub.android.ui.timebatch

import com.workpasshub.android.R
import com.workpasshub.android.i18n.inlineText

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import com.workpasshub.android.data.timebatch.*
import com.workpasshub.android.ui.Notice
import kotlinx.serialization.json.*

@Composable internal fun BatchDetailScreen(s:BatchViewState,c:TimeBatchController){
    val batch=s.batch ?: return
    var confirm by remember(batch.id){mutableStateOf<Pair<BatchUnit,String>?>(null)}
    var cancelling by remember(batch.id){mutableStateOf(false)}
    var reason by remember(batch.id){mutableStateOf("")}
    val enabled=!s.loading&&s.pending==null
    confirm?.let{(unit,stage)->AlertDialog(onDismissRequest={confirm=null},title={Text(batchLabel(stage))},text={Text(inlineText(R.string.inline_this_unit_includes_1_s_people_and_is_all_o_59365895, unit.includedCount))},confirmButton={TextButton(onClick={confirm=null;c.execute(unit,stage)},enabled=enabled){Text(inlineText(R.string.inline_confirm_563fd5ab))}},dismissButton={TextButton(onClick={confirm=null}){Text(inlineText(R.string.inline_back_5db5cac5))}})}
    if(cancelling)AlertDialog(onDismissRequest={cancelling=false},title={Text(inlineText(R.string.inline_cancel_remaining_work_98928488))},text={Column{Text(inlineText(R.string.inline_created_timesheets_remain_intact_enter_a_r_1fdf4e17));OutlinedTextField(reason,{reason=it.take(1000)},label={Text(inlineText(R.string.inline_reason_08ee62c0))})}},confirmButton={TextButton(onClick={cancelling=false;c.cancel(reason)},enabled=enabled&&reason.isNotBlank()){Text(inlineText(R.string.inline_confirm_cancellation_96466a94))}},dismissButton={TextButton(onClick={cancelling=false}){Text(inlineText(R.string.inline_back_5db5cac5))}})
    LazyColumn(Modifier.testTag("batch-detail"),contentPadding=PaddingValues(20.dp),verticalArrangement=Arrangement.spacedBy(14.dp)){
        item{Text("${batch.siteName} · ${batch.date}",style=MaterialTheme.typography.titleLarge);Text(batchLabel(batch.status));Text(batch.id,style=MaterialTheme.typography.bodySmall)
            Text(inlineText(R.string.inline_fixed_excluded_created_submitted_50eae7b9)+"${batch.selectedCount} / ${batch.excludedCount} / ${batch.savedCount} / ${batch.submittedCount}",modifier=Modifier.testTag("batch-progress"))
            Text(inlineText(R.string.inline_errors_warnings_unavailable_28b3c1e4)+"${batch.errorCount} / ${batch.warningCount} / ${batch.unavailableCount}")
            Notice(inlineText(R.string.inline_each_server_unit_has_at_most_1_s_fixed_slo_f0ef40dd, s.configuration?.limits?.unitSize ?: 10))
            Text(inlineText(R.string.inline_selection_fixed_at_d5a745b3)+com.workpasshub.android.ui.attendanceTime(batch.selectionCapturedAt,s.timezone))
        }
        item{BatchTemplateSummary(batch.template,inlineText(R.string.inline_shared_template_7637010d));if(batch.canEdit)OutlinedButton(onClick=c::editTemplate,enabled=enabled,modifier=Modifier.testTag("batch-template")){Text(inlineText(R.string.inline_edit_shared_template_e9e96209))}}
        item{Text(inlineText(R.string.inline_checked_64c36be8)+"${batch.previewProcessed} / ${batch.selectedCount}",modifier=Modifier.testTag("batch-preview-progress"));Text(if(batch.previewComplete)inlineText(R.string.inline_whole_batch_preview_complete_c04e6173)else inlineText(R.string.inline_whole_batch_preview_incomplete_first_page_768d8f54))
            if(batch.canPreview)Button(onClick={c.preview(restart=batch.previewComplete)},enabled=enabled,modifier=Modifier.testTag("batch-preview")){Text(if(batch.previewComplete)inlineText(R.string.inline_recheck_whole_batch_6d216f8c)else inlineText(R.string.inline_continue_whole_batch_preview_d58b2d89))}}
        item{Text(inlineText(R.string.inline_execution_units_b0c3747d),style=MaterialTheme.typography.titleLarge)}
        items(batch.units,key={it.id}){unit->Card(Modifier.fillMaxWidth().testTag("batch-unit-${unit.id}")){Column(Modifier.padding(14.dp),verticalArrangement=Arrangement.spacedBy(8.dp)){
            Text(inlineText(R.string.inline_unit_a1bb24aa)+(batch.units.indexOf(unit)+1));Text(batchLabel(unit.status));Text(inlineText(R.string.inline_included_created_submitted_08865a55)+"${unit.includedCount} / ${unit.savedCount} / ${unit.submittedCount}");Text(inlineText(R.string.inline_errors_warnings_658012a3)+"${unit.errorCount} / ${unit.warningCount}")
            Column(verticalArrangement=Arrangement.spacedBy(6.dp)){
                TextButton(onClick={c.items(unit=unit.id)},enabled=!s.loading,modifier=Modifier.testTag("batch-unit-items-${unit.id}")){Text(inlineText(R.string.inline_people_issues_8d61e58b))}
                if(unit.canSave)Button(onClick={confirm=unit to "save"},enabled=enabled&&batch.previewComplete,modifier=Modifier.testTag("batch-unit-save-${unit.id}")){Text(batchLabel("save"))}
                if(unit.canSubmit)Button(onClick={confirm=unit to "submit"},enabled=enabled&&batch.previewComplete,modifier=Modifier.testTag("batch-unit-submit-${unit.id}")){Text(batchLabel("submit"))}
                if(unit.includedCount>0 && unit.savedCount==0)TextButton(onClick={c.inspectLimits(unit,"save")},enabled=enabled,modifier=Modifier.testTag("batch-limits-save-${unit.id}")){Text(inlineText(R.string.inline_check_save_limits_713e1690))}
                if(unit.includedCount>0 && unit.savedCount==unit.includedCount && unit.submittedCount<unit.includedCount)TextButton(onClick={c.inspectLimits(unit,"submit")},enabled=enabled,modifier=Modifier.testTag("batch-limits-submit-${unit.id}")){Text(inlineText(R.string.inline_check_submit_limits_2dda37d0))}
                if(unit.canRefresh)OutlinedButton(onClick={c.execute(unit,"refresh")},enabled=enabled,modifier=Modifier.testTag("batch-unit-refresh-${unit.id}")){Text(batchLabel("refresh"))}
            }
        }}}
        item{Row(horizontalArrangement=Arrangement.spacedBy(8.dp)){Text(inlineText(R.string.inline_fixed_people_6f115f34),style=MaterialTheme.typography.titleLarge);if(s.unitFilter!=null)TextButton(onClick={c.items(unit=null)},enabled=!s.loading){Text(inlineText(R.string.inline_show_all_units_5e06a585))}}}
        items(s.items.items,key={it.itemId}){item->Card(Modifier.fillMaxWidth().testTag("batch-item-${item.itemId}")){Column(Modifier.padding(14.dp),verticalArrangement=Arrangement.spacedBy(8.dp)){
            Text(if(item.available)"${item.ordinal+1}. ${item.personName} · ${item.personCode}"else "${item.ordinal+1}. "+batchLabel("unavailable"));Text(batchLabel(item.status))
            if(item.available){
                BatchTemplateSummary(batch.template,inlineText(R.string.inline_template_0f9bef8d))
                if(item.override?.isNotEmpty()==true){Text(inlineText(R.string.inline_overrides_df030c59),style=MaterialTheme.typography.labelLarge);item.override.forEach{(key,value)->Text("${batchFieldLabel(key)}: "+if(value is JsonNull)inlineText(R.string.inline_no_interval_time_4899b99e)else value.jsonPrimitive.content)}}
                BatchTemplateSummary(item.effective,inlineText(R.string.inline_effective_input_993957e3))
                item.issues.forEach{Notice(it.message)}
                if(item.canEdit)OutlinedButton(onClick={c.editItem(item)},enabled=enabled,modifier=Modifier.testTag("batch-edit-${item.itemId}")){Text(inlineText(R.string.inline_override_this_person_8b819fa5))}
                if(item.target?.canOpenRecord==true)TextButton(onClick={c.openTarget(item)},enabled=!s.loading,modifier=Modifier.testTag("batch-target-${item.itemId}")){Text(inlineText(R.string.inline_open_saved_timesheet_55f0a7e5))}
            }else Notice(inlineText(R.string.inline_current_access_no_longer_permits_this_pers_bc8aa79d))
            if(item.canExclude)TextButton(onClick={c.exclude(item)},enabled=enabled,modifier=Modifier.testTag("batch-exclude-${item.itemId}")){Text(if(item.excluded)inlineText(R.string.inline_include_again_6c97136a)else inlineText(R.string.inline_exclude_214a9160))}
        }}}
        item{BatchPager(s.items.page,s.items.pageSize,s.items.total,s.loading){c.items(it)}}
        if(batch.canCancel)item{OutlinedButton(onClick={cancelling=true},enabled=enabled,modifier=Modifier.testTag("batch-cancel")){Text(inlineText(R.string.inline_cancel_remaining_work_98928488))}}
    }
}

private fun batchFieldLabel(value:String)=when(value){"startTime"->inlineText(R.string.inline_start_7d734349);"endTime"->inlineText(R.string.inline_end_a1c0e75a);"breakMinutes"->inlineText(R.string.inline_break_4fe4a645);"normalMinutes"->inlineText(R.string.inline_normal_bde8ad96);"otMinutes"->inlineText(R.string.inline_overtime_74df5fb1);"remark"->inlineText(R.string.inline_remark_b8b71345);else->value}
