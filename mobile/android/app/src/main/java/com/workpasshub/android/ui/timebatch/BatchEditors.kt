package com.workpasshub.android.ui.timebatch

import com.workpasshub.android.R
import com.workpasshub.android.i18n.inlineText

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import com.workpasshub.android.data.timebatch.*
import com.workpasshub.android.ui.*

@Composable internal fun BatchInputScreen(s:BatchViewState,c:TimeBatchController){
    val item=s.overrideItem
    val editor=s.templateEditor ?: s.overrideEditor
    val change:(BatchEditor)->Unit=if(item==null)c::template else c::itemEditor
    LazyColumn(Modifier.testTag("batch-editor").imePadding(),contentPadding=PaddingValues(20.dp),verticalArrangement=Arrangement.spacedBy(14.dp)){
        item{Text(if(item==null)inlineText(R.string.inline_shared_template_7637010d)else "${item.personName} · "+inlineText(R.string.inline_overrides_caeea550),style=MaterialTheme.typography.titleLarge)
            Notice(inlineText(R.string.inline_edits_below_are_not_on_the_server_until_sa_46133d5d))
            if(item!=null)Notice(inlineText(R.string.inline_check_only_fields_this_person_overrides_un_261fef81))
        }
        val fields=listOf("startTime" to inlineText(R.string.inline_start_hh_mm_b625d773),"endTime" to inlineText(R.string.inline_end_hh_mm_24_00_allowed_0550957a),"breakMinutes" to inlineText(R.string.inline_break_minutes_bcbd783a),"normalMinutes" to inlineText(R.string.inline_normal_minutes_67336002),"otMinutes" to inlineText(R.string.inline_overtime_minutes_93129af4),"remark" to inlineText(R.string.inline_remark_b8b71345))
        fields.forEach{(key,label)->item{
            if(item!=null)Row{Checkbox(key in s.overrideFields,{c.overrideField(key)},enabled=!s.loading,modifier=Modifier.testTag("batch-override-$key"));Text(inlineText(R.string.inline_override_dc319bd2)+label,Modifier.padding(top=12.dp))}
            val value=when(key){"startTime"->editor.start;"endTime"->editor.end;"breakMinutes"->editor.breaks;"normalMinutes"->editor.normal;"otMinutes"->editor.overtime;else->editor.remark}
            OutlinedTextField(value,{v->change(when(key){"startTime"->editor.copy(start=v);"endTime"->editor.copy(end=v);"breakMinutes"->editor.copy(breaks=v);"normalMinutes"->editor.copy(normal=v);"otMinutes"->editor.copy(overtime=v);else->editor.copy(remark=v.take(4000))})},label={Text(label)},singleLine=key!="remark",enabled=!s.loading&&(item==null||key in s.overrideFields),modifier=Modifier.fillMaxWidth().testTag("batch-field-$key"))
        }}
        item{Button(onClick={if(item==null)c.saveTemplate()else c.saveOverride()},enabled=!s.loading&&s.pending==null,modifier=Modifier.fillMaxWidth().testTag("batch-editor-save")){Text(inlineText(R.string.inline_save_server_input_098024f6))}
            if(item!=null)OutlinedButton(onClick={c.saveOverride(clear=true)},enabled=!s.loading&&s.pending==null,modifier=Modifier.testTag("batch-override-clear")){Text(inlineText(R.string.inline_clear_all_overrides_5b3f5812))}}
    }
}

@Composable internal fun BatchTemplateSummary(value:BatchTemplate?,title:String){
    Text(title,style=MaterialTheme.typography.labelLarge)
    if(value==null)Text(inlineText(R.string.inline_not_entered_298606e9))else{
        Text(if(value.startTime!=null)"${value.startTime} → ${value.endTime}"else inlineText(R.string.inline_explicit_minutes_without_an_interval_897398bc))
        Text(inlineText(R.string.inline_normal_ot_break_1c1aba54)+"${value.normalMinutes} / ${value.otMinutes} / ${value.breakMinutes}")
        if(value.remark.isNotBlank())Text(value.remark)
    }
}

@Composable internal fun BatchTargetScreen(s:BatchViewState,c:TimeBatchController,model:WorkPassViewModel){
    val target=s.target ?: return
    LazyColumn(Modifier.testTag("batch-target"),contentPadding=PaddingValues(20.dp),verticalArrangement=Arrangement.spacedBy(14.dp)){
        item{Text(target.personName,style=MaterialTheme.typography.titleLarge);Text("${target.siteName} · ${target.date}");Text(target.id);Text("${target.status} · v${target.version}");Text("${target.startTime.orEmpty()} → ${target.endTime.orEmpty()}");KeyValue(inlineText(R.string.inline_normal_overtime_c084410b),"${target.normalMinutes} / ${target.otMinutes}");Text(target.remark)}
        item{Notice(inlineText(R.string.inline_this_is_the_exact_server_timesheet_after_e_618ce3bc))}
        if(target.canEdit)item{Button(onClick={model.editTime(target)},enabled=!s.loading,modifier=Modifier.testTag("batch-edit-target")){Text(inlineText(R.string.inline_edit_through_normal_timesheet_form_dc85e695))}}
        item{TextButton(onClick={c.closeTarget()},enabled=!s.loading){Text(inlineText(R.string.inline_return_to_batch_units_7fd0e4d7))}}
    }
}
