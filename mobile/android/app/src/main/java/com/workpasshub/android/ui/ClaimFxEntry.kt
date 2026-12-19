package com.workpasshub.android.ui

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.KeyboardType
import com.workpasshub.android.R
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.math.BigDecimal
import java.util.Currency

internal data class ClaimFxEntry(val currency: String = "", val source: String = "", val target: String = "", val reference: String = "", val confirmed: Boolean = false)

internal fun validClaimCurrency(code: String): Boolean = runCatching {
    code.matches(Regex("[A-Z]{3}")) && Currency.getInstance(code).defaultFractionDigits in 0..3
}.getOrDefault(false)

internal fun claimFxForEntry(fx: ClaimFxEntry, targetCurrency: String): JsonObject? {
    if (!validClaimCurrency(fx.currency) || !validClaimCurrency(targetCurrency) || fx.currency == targetCurrency || !fx.confirmed || fx.reference.isBlank() || fx.reference.trim().length > 160) return null
    val denominator = claimMinorUnits(fx.source, fx.currency) ?: return null
    val numerator = claimMinorUnits(fx.target, targetCurrency) ?: return null
    return buildJsonObject { put("numerator", numerator); put("denominator", denominator); put("confirmed", true); put("reference", fx.reference.trim()) }
}

internal fun claimFxFromReceipt(receipt: JsonObject, targetCurrency: String): ClaimFxEntry? {
    val source = (receipt["originalCurrency"] as? kotlinx.serialization.json.JsonPrimitive)?.content ?: return null
    val fx = parseClaimFxReview(receipt) ?: return null
    if (!validClaimCurrency(source) || !validClaimCurrency(targetCurrency) || source == targetCurrency) return null
    fun major(value: Long, currency: String) = BigDecimal.valueOf(value).movePointLeft(Currency.getInstance(currency).defaultFractionDigits).toPlainString()
    return ClaimFxEntry(source, major(fx.denominator, source), major(fx.numerator, targetCurrency), fx.reference, fx.confirmed)
}

@Composable
internal fun ClaimFxInputs(value: ClaimFxEntry, targetCurrency: String, enabled: Boolean, onChange: (ClaimFxEntry, Boolean) -> Unit) {
    OutlinedTextField(value.currency, { onChange(ClaimFxEntry(currency = it.uppercase().filter { c -> c in 'A'..'Z' }.take(3)), true) },
        label = { Text(stringResource(R.string.claim_fx_entry_currency)) }, singleLine = true, enabled = enabled, modifier = Modifier.fillMaxWidth().testTag("claim-fx-currency"))
    if (value.currency != targetCurrency) {
        Text(stringResource(R.string.claim_fx_entry_help), style = MaterialTheme.typography.bodySmall)
        OutlinedTextField(value.source, { onChange(value.copy(source = it.take(20), confirmed = false), false) }, label = { Text(stringResource(R.string.claim_fx_entry_source, value.currency)) }, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal), singleLine = true, enabled = enabled, modifier = Modifier.fillMaxWidth().testTag("claim-fx-source"))
        OutlinedTextField(value.target, { onChange(value.copy(target = it.take(20), confirmed = false), false) }, label = { Text(stringResource(R.string.claim_fx_entry_target, targetCurrency)) }, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal), singleLine = true, enabled = enabled, modifier = Modifier.fillMaxWidth().testTag("claim-fx-target"))
        OutlinedTextField(value.reference, { onChange(value.copy(reference = it.take(160), confirmed = false), false) }, label = { Text(stringResource(R.string.claim_fx_entry_reference)) }, enabled = enabled, modifier = Modifier.fillMaxWidth().testTag("claim-fx-reference"))
        Row { Checkbox(value.confirmed, { onChange(value.copy(confirmed = it), false) }, enabled = enabled, modifier = Modifier.testTag("claim-fx-confirm")); Text(stringResource(R.string.claim_fx_entry_confirm)) }
    }
}
