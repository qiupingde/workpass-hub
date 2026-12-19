package com.workpasshub.android.ui

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.workpasshub.android.R
import com.workpasshub.android.data.ClaimEligibility
import com.workpasshub.android.i18n.AppLanguageRuntime
import java.math.BigDecimal
import java.text.NumberFormat
import java.util.Currency
import java.util.Locale

private val words = listOf(
 R.string.claim_eligibility_0,R.string.claim_eligibility_1,R.string.claim_eligibility_2,R.string.claim_eligibility_3,R.string.claim_eligibility_4,
 R.string.claim_eligibility_5,R.string.claim_eligibility_6,R.string.claim_eligibility_7,R.string.claim_eligibility_8,R.string.claim_eligibility_9,
 R.string.claim_eligibility_10,R.string.claim_eligibility_11,R.string.claim_eligibility_12,R.string.claim_eligibility_13,R.string.claim_eligibility_14,
 R.string.claim_eligibility_15,R.string.claim_eligibility_16,
)
@Composable internal fun ClaimEligibilityPanel(enabled: Boolean, value: ClaimEligibility?, failed: Boolean, retry: () -> Unit) {
    fun money(cents: Long, currency: String): String {
        val unit = Currency.getInstance(currency)
        return NumberFormat.getCurrencyInstance(Locale.forLanguageTag(AppLanguageRuntime.currentTag())).apply { this.currency = unit; minimumFractionDigits = unit.defaultFractionDigits; maximumFractionDigits = unit.defaultFractionDigits }.format(BigDecimal.valueOf(cents, unit.defaultFractionDigits))
    }
    @Composable fun label(i:Int)=stringResource(words[i])
    @Composable fun limit(mode:String, cents:Long?, currency:String):String = when(mode) { "unlimited" -> label(14); "unset" -> label(15); else -> money(requireNotNull(cents),currency) }
    Surface(tonalElevation = 1.dp, shape = MaterialTheme.shapes.medium, modifier = Modifier.fillMaxWidth().testTag("claim-eligibility-panel")) {
      Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(label(0), style=MaterialTheme.typography.titleSmall, fontWeight=FontWeight.SemiBold)
        when {
          !enabled -> Text(label(1),style=MaterialTheme.typography.bodySmall)
          failed -> { Text(label(3),color=MaterialTheme.colorScheme.error); TextButton(onClick=retry){Text(label(4))} }
          value==null -> Text(label(2),style=MaterialTheme.typography.bodySmall)
          else -> {
            Text(label(if(value.eligible) 5 else 6), color=if(value.eligible) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.error)
            Column(Modifier.testTag("claim-eligibility-per-claim")) { KeyValue(label(7),limit(value.perClaim.mode,value.perClaim.cents,value.currency)) }
            value.buckets.forEachIndexed { index,b ->
              HorizontalDivider()
              Column(Modifier.testTag("claim-eligibility-bucket-$index"), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(label(if(index==0) 8 else 9)+" · "+b.bucket,style=MaterialTheme.typography.labelLarge)
                KeyValue(label(10),limit(b.mode,b.grantedCents,value.currency))
                KeyValue(label(11),money(b.reservedCents,value.currency))
                KeyValue(label(12),money(b.spentCents,value.currency))
                KeyValue(label(13),limit(b.mode,b.availableCents,value.currency))
              }
            }
            Text(label(16),style=MaterialTheme.typography.bodySmall,color=MaterialTheme.colorScheme.onSurfaceVariant)
          }
        }
      }
    }
}
