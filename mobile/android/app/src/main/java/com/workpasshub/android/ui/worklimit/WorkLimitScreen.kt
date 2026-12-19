package com.workpasshub.android.ui.worklimit

import com.workpasshub.android.R
import com.workpasshub.android.i18n.inlineText

import androidx.activity.compose.BackHandler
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
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.workpasshub.android.data.worklimit.*
import com.workpasshub.android.ui.*
import kotlinx.serialization.json.*

fun limitLabel(code:String):String=when(code) {
    "not_configured"->inlineText(R.string.inline_company_limit_policy_is_not_configured_thi_1e89cf6f)
    "configured"->inlineText(R.string.inline_company_policy_configured_45d91e19)
    "allowed"->inlineText(R.string.inline_allowed_by_this_assessment_fac26dc4)
    "warning"->inlineText(R.string.inline_warning_review_the_limits_c39a18e1)
    "blocked","work_limit_exceeded"->inlineText(R.string.inline_this_operation_exceeds_the_company_s_enfor_99519785)
    "source_changed","work_limit_source_changed"->inlineText(R.string.inline_source_or_policy_changed_refresh_and_evalu_25c496f8)
    "save","time.save","batch.unit.save"->inlineText(R.string.inline_save_timesheet_drafts_e76174aa)
    "submit","time.submit","batch.unit.submit"->inlineText(R.string.inline_submit_timesheets_fccec7a4)
    "approve","time.approve"->inlineText(R.string.inline_approve_timesheet_f089ec15)
    "attendance.drafts.create"->inlineText(R.string.inline_create_drafts_from_attendance_259aab5b)
    "day"->inlineText(R.string.inline_day_c3e8a5a0)
    "week"->inlineText(R.string.inline_week_aba60cef)
    "month"->inlineText(R.string.inline_month_846566a7)
    "work_minutes"->inlineText(R.string.inline_normal_overtime_minutes_53aa4f88)
    "overtime_minutes"->inlineText(R.string.inline_overtime_minutes_93129af4)
    "warn"->inlineText(R.string.inline_warn_ccbea590)
    "block"->inlineText(R.string.inline_block_worsening_overage_a5453148)
    "pending"->inlineText(R.string.inline_exception_awaiting_review_ed55b42b)
    "approved"->inlineText(R.string.inline_exception_approved_original_operation_stil_a354ebf9)
    "rejected"->inlineText(R.string.inline_exception_rejected_f68f25e2)
    "cancelled"->inlineText(R.string.inline_exception_cancelled_533b3b99)
    "consumed"->inlineText(R.string.inline_exception_consumed_by_an_operation_0cc17248)
    "limit_unknown_outcome"->inlineText(R.string.inline_an_earlier_request_has_an_unknown_result_r_56d6c6d7)
    "limit_network_error"->inlineText(R.string.inline_connection_failed_a_sent_request_may_have_3be7d0e8)
    "limit_recovery_unreadable"->inlineText(R.string.inline_the_protected_request_cannot_be_read_conta_96eb2d62)
    "limit_unit_blocked"->inlineText(R.string.inline_the_whole_unit_was_blocked_no_member_of_th_8e78e933)
    "limit_operation_warning"->inlineText(R.string.inline_operation_completed_with_a_work_limit_warn_f0cff249)
    "limit_operation_committed"->inlineText(R.string.inline_the_original_operation_returned_a_confirme_ececad1a)
    "limit_no_evaluation","limit_authorization_unavailable"->inlineText(R.string.inline_this_action_is_not_available_under_your_cu_bcbbec8f)
    "limit_reason_required"->inlineText(R.string.inline_enter_a_reason_up_to_1_000_characters_928b094c)
    "limit_request_failed","invalid_response","request_failed","record_unavailable"->inlineText(R.string.inline_unable_to_read_or_complete_this_request_re_d899b12a)
    else->inlineText(R.string.inline_the_server_returned_another_condition_cont_2117e82a)
}

@Composable fun WorkLimitScreen(model:WorkPassViewModel) {
    val c=model.workLimitController
    val s=c.state.collectAsStateWithLifecycle().value ?: return
    BackHandler(enabled=!s.loading,onBack=c::back)
    s.error?.let { error -> AlertDialog(onDismissRequest=c::dismiss,title={Text(inlineText(R.string.inline_unable_to_continue_ce8101ad))},text={Text(if(error.contains(' ')||error.any{it.code>127})error else limitLabel(error))},confirmButton={TextButton(onClick=c::dismiss){Text(inlineText(R.string.inline_ok_3215dae8))}}) }
    Surface(Modifier.fillMaxSize()) {Column(Modifier.safeDrawingPadding()) {
        Row(Modifier.fillMaxWidth(),horizontalArrangement=Arrangement.SpaceBetween){
            TextButton(onClick=c::back,enabled=!s.loading,modifier=Modifier.testTag("limit-back")){Text(inlineText(R.string.inline_back_5db5cac5))}
            TextButton(onClick=c::refresh,enabled=!s.loading&&!(s.view==LimitView.OPERATION&&s.executionResult!=null),modifier=Modifier.testTag("limit-refresh")){Text(inlineText(R.string.inline_refresh_cba212b1))}
        }
        Column(Modifier.padding(horizontal=20.dp)){Text(inlineText(R.string.inline_work_limits_and_exceptions_95200cf0),style=MaterialTheme.typography.headlineSmall);Text(s.companyName)}
        if(s.loading)LinearProgressIndicator(Modifier.fillMaxWidth().testTag("limit-loading"))
        if(s.unavailable)Notice(inlineText(R.string.inline_this_record_or_feature_is_unavailable_unde_7a1317bb))
        s.pending?.let {Column(Modifier.padding(16.dp),verticalArrangement=Arrangement.spacedBy(8.dp)){
            Notice(limitLabel("limit_unknown_outcome"))
            Button(onClick=c::recover,enabled=!s.loading,modifier=Modifier.testTag("limit-recover")){Text(inlineText(R.string.inline_recover_exact_request_9b67b167))}
        }}
        when(s.view){
            LimitView.USAGE->Usage(s)
            LimitView.OPERATION,LimitView.EXCEPTION->Operation(s,c)
            LimitView.REQUESTS->Requests(s,c)
            LimitView.TARGET->Target(s)
        }
    }}
}

@Composable private fun Policy(policy:LimitPolicy?,status:String,timezone:String,counted:List<String>) {
    Text(limitLabel(status),Modifier.testTag("limit-status"),style=MaterialTheme.typography.titleMedium)
    Text(inlineText(R.string.inline_company_time_zone_6b20c881)+timezone)
    policy?.let {p->
        Text("${p.name} · v${p.revision}",Modifier.testTag("limit-policy"))
        Text(inlineText(R.string.inline_enforcement_starts_at_0e74bbe1)+limitLabel(p.definition.enforcementStage))
        if(p.definition.rules.any{it.window=="week"})Text(inlineText(R.string.inline_configured_week_starts_f9a60b7b)+listOf(inlineText(R.string.inline_sunday_ef140312),inlineText(R.string.inline_monday_3a96146d),inlineText(R.string.inline_tuesday_2e2c323e),inlineText(R.string.inline_wednesday_44bd9fa7),inlineText(R.string.inline_thursday_006051de),inlineText(R.string.inline_friday_42cb3e01),inlineText(R.string.inline_saturday_de063e3b)).getOrElse(p.definition.weekStartsOn){inlineText(R.string.inline_unknown_d748bba5)})
    }
    if(counted.isNotEmpty())Text(inlineText(R.string.inline_counted_timesheet_statuses_b4965d09)+counted.joinToString(" / "){when(it){"draft"->inlineText(R.string.inline_draft_ce895273);"submitted"->inlineText(R.string.inline_submitted_9a70a596);"approved"->inlineText(R.string.inline_approved_bf557255);"rejected"->inlineText(R.string.inline_returned_41c726ac);"void"->inlineText(R.string.inline_void_62a7cd2a);else->inlineText(R.string.inline_other_status_d04da707)}})
    Notice(inlineText(R.string.inline_totals_combine_this_person_s_sites_within_40d3a81b))
}
@Composable private fun MetricLine(title:String,value:Int){Row(Modifier.fillMaxWidth(),horizontalArrangement=Arrangement.SpaceBetween){Text(title,Modifier.weight(1f));Text("$value "+inlineText(R.string.inline_min_c9826745))}}
@Composable private fun WindowHeading(window:String,metric:String,start:String,end:String,mode:String){Text(limitLabel(window)+" · "+limitLabel(metric),style=MaterialTheme.typography.titleSmall);Text("$start → $end");Text(limitLabel(mode))}
@Composable private fun Usage(s:WorkLimitState) {
    val u=s.usage ?: return
    LazyColumn(Modifier.testTag("limit-usage"),contentPadding=PaddingValues(20.dp),verticalArrangement=Arrangement.spacedBy(12.dp)) {
        item{Text(inlineText(R.string.inline_current_total_for_the_authorized_timesheet_f100dca2));Text(u.timesheetId,style=MaterialTheme.typography.labelSmall);Policy(u.policy,u.status,u.timezone,u.countedStatuses)}
        items(u.windows){w->Card(Modifier.fillMaxWidth()){Column(Modifier.padding(14.dp),verticalArrangement=Arrangement.spacedBy(6.dp)){
            WindowHeading(w.window,w.metric,w.startDate,w.endDate,w.mode)
            MetricLine(inlineText(R.string.inline_current_aggregate_cd940326),w.currentMinutes);MetricLine(inlineText(R.string.inline_configured_maximum_c10c1751),w.maxMinutes);MetricLine(inlineText(R.string.inline_over_limit_919d23cb),w.overByMinutes)
        }}}
        item{Notice(inlineText(R.string.inline_this_is_a_current_aggregate_not_permission_3d400d2a))}
    }
}
@Composable private fun Assessment(value:LimitPreview) {
    Text(limitLabel(value.operation.action),style=MaterialTheme.typography.titleLarge)
    Policy(value.policy,value.status,value.timezone,value.countedStatuses)
    Notice(inlineText(R.string.inline_preview_only_the_original_operation_rechec_8a251199))
    value.assessments.forEach {w->Card(Modifier.fillMaxWidth()){Column(Modifier.padding(14.dp),verticalArrangement=Arrangement.spacedBy(6.dp)){
        Text(w.personName);WindowHeading(w.window,w.metric,w.startDate,w.endDate,w.mode)
        MetricLine(inlineText(R.string.inline_before_this_operation_43e364c8),w.previousMinutes);MetricLine(inlineText(R.string.inline_net_change_fd352d13),w.deltaMinutes);MetricLine(inlineText(R.string.inline_after_this_operation_10a6a0e0),w.proposedMinutes);MetricLine(inlineText(R.string.inline_configured_maximum_c10c1751),w.maxMinutes);MetricLine(inlineText(R.string.inline_over_limit_919d23cb),w.overByMinutes)
        Text(limitLabel(w.outcome));if(w.overByMinutes>0&&!w.worsening)Text(inlineText(R.string.inline_the_existing_overage_is_not_increased_by_t_3b004a5e))
    }}}
}
@Composable private fun Operation(s:WorkLimitState,c:WorkLimitController) {
    var requestReason by remember(s.evaluation?.id){mutableStateOf("")}
    var cancelReason by remember(s.exception?.id){mutableStateOf("")}
    var confirmExecute by remember(s.exception?.id){mutableStateOf(false)}
    val enabled=!s.loading&&s.pending==null&&!s.unavailable
    if(confirmExecute)AlertDialog(onDismissRequest={confirmExecute=false},title={Text(inlineText(R.string.inline_retry_the_exact_original_operation_d253686e))},text={Text(inlineText(R.string.inline_the_approved_exception_applies_to_this_who_83a6312d))},confirmButton={TextButton(onClick={confirmExecute=false;c.executeAuthorized()},enabled=enabled,modifier=Modifier.testTag("limit-confirm-execute")){Text(inlineText(R.string.inline_execute_original_operation_45dccf23))}},dismissButton={TextButton(onClick={confirmExecute=false}){Text(inlineText(R.string.inline_back_5db5cac5))}})
    LazyColumn(Modifier.testTag("limit-operation"),contentPadding=PaddingValues(20.dp),verticalArrangement=Arrangement.spacedBy(12.dp)) {
        s.message?.let {item{Notice(limitLabel(it))}}
        if(s.warnings.isNotEmpty())item{LimitWarnings(s.warnings)}
        items(c.executedTargetIds()){id->TextButton(onClick={c.openExecutedTarget(id)},enabled=enabled,modifier=Modifier.testTag("limit-executed-$id")){Text(inlineText(R.string.inline_read_resulting_timesheet_0357dfe5)+id)}}
        s.exception?.let {x->item{
            Text(limitLabel(x.status),Modifier.testTag("limit-exception-status"),style=MaterialTheme.typography.titleMedium)
            Text(x.id,style=MaterialTheme.typography.labelSmall);Text(x.reason)
            x.reviewReason?.let{Text(inlineText(R.string.inline_review_note_5428191d)+it)}
            Text(if(x.sourceCurrent)inlineText(R.string.inline_the_evaluated_source_is_still_current_b9acf0b5)else inlineText(R.string.inline_the_evaluated_source_has_changed_4ee6fe1f),Modifier.testTag("limit-source-current"))
            Notice(inlineText(R.string.inline_hr_reviews_exceptions_on_desktop_using_ano_aabdeb4f))
        }}
        s.preview?.let {item{Assessment(it)}}
        if(s.operation!=null&&s.view==LimitView.OPERATION&&s.executionResult==null)item{
            OutlinedButton(onClick=c::preview,enabled=enabled,modifier=Modifier.testTag("limit-preview")){Text(inlineText(R.string.inline_recheck_this_exact_operation_cb4ceb18))}
        }
        if(s.evaluation==null&&s.preview?.canCreateEvaluation==true)item{
            Button(onClick=c::createEvaluation,enabled=enabled,modifier=Modifier.testTag("limit-create-evaluation")){Text(inlineText(R.string.inline_save_evaluation_for_an_exception_6fe980b2))}
        }
        s.evaluation?.let {e->item{
            Text(inlineText(R.string.inline_saved_evaluation_56513146)+e.id,style=MaterialTheme.typography.labelSmall)
            if(!e.sourceCurrent)Notice(limitLabel("source_changed"))
            if(e.canRequestException&&e.sourceCurrent&&"time.write" in s.identity.permissions&&s.exception==null){
                OutlinedTextField(requestReason,{requestReason=it.take(1000)},label={Text(inlineText(R.string.inline_exception_reason_84a1c1a9))},modifier=Modifier.fillMaxWidth().testTag("limit-request-reason"),enabled=enabled)
                Button(onClick={c.requestException(requestReason)},enabled=enabled&&requestReason.isNotBlank(),modifier=Modifier.testTag("limit-request-exception")){Text(inlineText(R.string.inline_request_this_exact_exception_bc744b49))}
            }
            if(e.exceptionId!=null&&s.exception==null)TextButton(onClick={c.exception(e.exceptionId)},enabled=enabled,modifier=Modifier.testTag("limit-open-existing")){Text(inlineText(R.string.inline_open_associated_exception_6c979c46))}
        }}
        if(s.executionResult?.get("outcome")?.jsonPrimitive?.contentOrNull=="blocked")item{Notice(inlineText(R.string.inline_return_to_the_original_batch_refresh_the_u_310ae3f0))}
        s.exception?.let{x->
            if(x.mayExecute(s.identity.userId)&&s.executionResult?.get("outcome")?.jsonPrimitive?.contentOrNull!="blocked")item{Button(onClick={confirmExecute=true},enabled=enabled,modifier=Modifier.testTag("limit-execute")){Text(inlineText(R.string.inline_retry_original_operation_with_approval_136ff0c4))}}
            if(x.canCancel)item{
                OutlinedTextField(cancelReason,{cancelReason=it.take(1000)},label={Text(inlineText(R.string.inline_cancellation_reason_5f657cd4))},modifier=Modifier.fillMaxWidth().testTag("limit-cancel-reason"),enabled=enabled)
                OutlinedButton(onClick={c.cancel(cancelReason)},enabled=enabled&&cancelReason.isNotBlank(),modifier=Modifier.testTag("limit-cancel")){Text(inlineText(R.string.inline_cancel_request_b9355cb1))}
            }
        }
        items(s.preview?.targets.orEmpty()){t->Card(Modifier.fillMaxWidth()){Column(Modifier.padding(12.dp)){
            Text("${t.personName} · ${t.date}")
            t.after?.let{MetricLine(inlineText(R.string.inline_this_target_s_normal_minutes_9c099c60),it.normalMinutes);MetricLine(inlineText(R.string.inline_this_target_s_overtime_minutes_94ae3d8d),it.otMinutes)}
            if(t.timesheetId!=null&&t.before!=null)TextButton(onClick={c.openTarget(t)},enabled=enabled,modifier=Modifier.testTag("limit-target-${t.timesheetId}")){Text(inlineText(R.string.inline_open_exact_timesheet_53501d15))}
        }}}
    }
}
@Composable private fun Requests(s:WorkLimitState,c:WorkLimitController) {
    LazyColumn(Modifier.testTag("limit-requests"),contentPadding=PaddingValues(20.dp),verticalArrangement=Arrangement.spacedBy(12.dp)) {
        item{Row(Modifier.horizontalScroll(rememberScrollState()),horizontalArrangement=Arrangement.spacedBy(8.dp)){
            FilterChip(selected=!s.showEvaluations,onClick={c.requests()},enabled=!s.loading,label={Text(inlineText(R.string.inline_my_exception_requests_598784b5))},modifier=Modifier.testTag("limit-tab-exceptions"))
            FilterChip(selected=s.showEvaluations,onClick={c.evaluations()},enabled=!s.loading,label={Text(inlineText(R.string.inline_saved_evaluations_4819fafe))},modifier=Modifier.testTag("limit-tab-evaluations"))
        }}
        if(s.showEvaluations){
            if(s.evaluations.items.isEmpty()&&!s.loading)item{WorkspaceEmptyCard(inlineText(R.string.inline_no_saved_evaluations_a1d4b706))}
            items(s.evaluations.items,key={it.id}){x->Card(Modifier.fillMaxWidth()){Column(Modifier.padding(14.dp),verticalArrangement=Arrangement.spacedBy(6.dp)){
                Text(limitLabel(x.status));Text(limitLabel(x.action));Text(x.requestedByName);Text(inlineText(R.string.inline_targets_f33216db)+x.targetCount);Text(x.people.joinToString(" / "){it.name})
                Text(inlineText(R.string.inline_current_source_is_not_checked_in_this_list_42af9b15))
                TextButton(onClick={c.evaluation(x.id)},enabled=!s.loading,modifier=Modifier.testTag("limit-evaluation-${x.id}")){Text(inlineText(R.string.inline_open_saved_evaluation_26d627c1))}
            }}}
            item{Row(horizontalArrangement=Arrangement.spacedBy(12.dp)){
                TextButton(onClick={c.evaluations(s.evaluations.page-1)},enabled=!s.loading&&s.evaluations.page>1){Text(inlineText(R.string.inline_previous_3438eb72))}
                Text("${s.evaluations.page} · ${s.evaluations.total}")
                TextButton(onClick={c.evaluations(s.evaluations.page+1)},enabled=!s.loading&&s.evaluations.page*s.evaluations.pageSize<s.evaluations.total){Text(inlineText(R.string.inline_next_f9809aea))}
            }}
        }else{
        item{Text(inlineText(R.string.inline_my_exception_requests_598784b5));Row(Modifier.horizontalScroll(rememberScrollState()),horizontalArrangement=Arrangement.spacedBy(8.dp)){listOf("","pending","approved","rejected","cancelled","consumed").forEach{status->FilterChip(selected=s.requestStatus==status,onClick={c.requests(status=status)},enabled=!s.loading,label={Text(if(status.isEmpty())inlineText(R.string.inline_all_eae0ae1b)else limitLabel(status))})}}}
        if(s.requests.items.isEmpty()&&!s.loading)item{WorkspaceEmptyCard(inlineText(R.string.inline_no_requests_in_this_view_a310f243))}
        items(s.requests.items,key={it.id}){x->Card(Modifier.fillMaxWidth()){Column(Modifier.padding(14.dp),verticalArrangement=Arrangement.spacedBy(6.dp)){
            Text(limitLabel(x.status));Text(limitLabel(x.action));Text(x.requestedByName);Text(inlineText(R.string.inline_targets_f33216db)+x.targetCount);Text(x.people.joinToString(" / "){it.name});Text(inlineText(R.string.inline_current_source_is_not_checked_in_this_list_42772a7c));Text(x.id,style=MaterialTheme.typography.labelSmall)
            TextButton(onClick={c.exception(x.id)},enabled=!s.loading,modifier=Modifier.testTag("limit-exception-${x.id}")){Text(inlineText(R.string.inline_open_request_7193cb95))}
        }}}
        item{Row(horizontalArrangement=Arrangement.spacedBy(12.dp)){
            TextButton(onClick={c.requests(s.requests.page-1)},enabled=!s.loading&&s.requests.page>1){Text(inlineText(R.string.inline_previous_3438eb72))}
            Text("${s.requests.page} · ${s.requests.total}")
            TextButton(onClick={c.requests(s.requests.page+1)},enabled=!s.loading&&s.requests.page*s.requests.pageSize<s.requests.total){Text(inlineText(R.string.inline_next_f9809aea))}
        }}
        }
    }
}
@Composable private fun Target(s:WorkLimitState){val row=s.target ?: return;LazyColumn(contentPadding=PaddingValues(20.dp),verticalArrangement=Arrangement.spacedBy(12.dp),modifier=Modifier.testTag("limit-target")){
    item{Text(row.personName);Text(row.date);StatusBadge(row.status);Text(row.siteName);Text(row.id,style=MaterialTheme.typography.labelSmall);MetricLine(inlineText(R.string.inline_normal_9b6287f3),row.normalMinutes);MetricLine(inlineText(R.string.inline_overtime_74df5fb1),row.otMinutes);Text(row.remark);Notice(inlineText(R.string.inline_read_only_exact_record_current_authorizati_aaa1475e))}
}}

@Composable fun LimitWarnings(warnings:List<LimitWarning>) {
    if(warnings.isEmpty())return
    Text(inlineText(R.string.inline_completed_with_warnings_recorded_at_execut_ac9c7a2b),style=MaterialTheme.typography.titleMedium)
    warnings.forEach { w -> Card(Modifier.fillMaxWidth()) {Column(Modifier.padding(12.dp),verticalArrangement=Arrangement.spacedBy(6.dp)) {
        Text(inlineText(R.string.inline_person_6b336661)+w.personId,style=MaterialTheme.typography.labelSmall)
        WindowHeading(w.window,w.metric,w.startDate,w.endDate,"warn")
        MetricLine(inlineText(R.string.inline_before_execution_e38ae387),w.previousMinutes);MetricLine(inlineText(R.string.inline_after_execution_2bfcfbdb),w.proposedMinutes);MetricLine(inlineText(R.string.inline_configured_maximum_c10c1751),w.maxMinutes);MetricLine(inlineText(R.string.inline_over_limit_919d23cb),w.overByMinutes)
    }}}
}
