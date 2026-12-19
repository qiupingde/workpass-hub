package com.workpasshub.android.ui

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.workpasshub.android.R
import com.workpasshub.android.data.LeaveSegment
import com.workpasshub.android.i18n.AppLanguageRuntime
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import java.util.Locale

/** Call only with fully validated roster segments. */
@Composable internal fun RosterLeaveDetails(segments: List<LeaveSegment>) {
 val formatter=DateTimeFormatter.ofLocalizedDate(FormatStyle.MEDIUM).withLocale(Locale.forLanguageTag(AppLanguageRuntime.currentTag()))
 fun time(value:Int)=String.format(Locale.ROOT,"%02d:%02d",value/60,value%60)
 Card { Column(Modifier.padding(16.dp),verticalArrangement=Arrangement.spacedBy(8.dp)) {
  Text(stringResource(R.string.leave_roster_display_0),style=MaterialTheme.typography.titleMedium)
  Text(stringResource(R.string.leave_roster_display_4),style=MaterialTheme.typography.bodySmall)
  segments.forEach { s ->
   Surface(shape=MaterialTheme.shapes.medium,color=MaterialTheme.colorScheme.surfaceVariant) { Column(Modifier.fillMaxWidth().padding(12.dp)) {
    Text(stringResource(R.string.leave_roster_display_1)+" · "+LocalDate.parse(requireNotNull(s.businessDate)).format(formatter))
    Text(stringResource(R.string.leave_roster_display_2)+" · "+LocalDate.parse(s.date).format(formatter))
    Text(stringResource(R.string.leave_roster_display_3)+" · "+time(s.startMinute)+"–"+time(s.endMinute))
   } }
  }
 } }
}
