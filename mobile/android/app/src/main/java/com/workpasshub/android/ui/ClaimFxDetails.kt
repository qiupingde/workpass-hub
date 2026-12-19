package com.workpasshub.android.ui

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.res.stringResource
import com.workpasshub.android.R
import java.math.BigInteger
import java.util.Currency
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.longOrNull

internal data class ClaimFxReview(
    val reference: String,
    val confirmed: Boolean,
    val numerator: Long,
    val denominator: Long,
    val convertedMinor: Int?,
)

/** The persisted fraction is target minor units per source minor unit. */
internal fun parseClaimFxReview(receipt: JsonObject): ClaimFxReview? {
    val fx = receipt["fx"] as? JsonObject ?: return null
    fun number(objectValue: JsonObject, key: String) = (objectValue[key] as? JsonPrimitive)?.takeUnless { it.isString }?.longOrNull
    val original = number(receipt, "originalCents") ?: return null
    val numerator = number(fx, "numerator") ?: return null
    val denominator = number(fx, "denominator") ?: return null
    val reference = (fx["reference"] as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull ?: return null
    val confirmed = (fx["confirmed"] as? JsonPrimitive)?.takeUnless { it.isString }?.booleanOrNull ?: return null
    if (original !in 1L..1_000_000_000L || numerator !in 1L..1_000_000_000L || denominator !in 1L..1_000_000_000L || reference.isBlank()) return null
    val divisor = BigInteger.valueOf(denominator)
    val converted = BigInteger.valueOf(original).multiply(BigInteger.valueOf(numerator)).add(divisor.divide(BigInteger.valueOf(2))).divide(divisor)
    val minor = converted.takeIf { confirmed && it.signum() > 0 && it <= BigInteger.valueOf(1_000_000_000) }?.toInt()
    return ClaimFxReview(reference, confirmed, numerator, denominator, minor)
}

@Composable
internal fun ClaimFxDetails(receipt: JsonObject, targetCurrency: String, formatMoney: (Int, String) -> String) {
    if (!receipt.containsKey("fx")) return
    val review = parseClaimFxReview(receipt)
    if (review == null) {
        Text(stringResource(R.string.claim_fx_unavailable), color = MaterialTheme.colorScheme.error)
        return
    }
    val source = (receipt["originalCurrency"] as? JsonPrimitive)?.contentOrNull.orEmpty()
    val supportedCurrencies = runCatching {
        listOf(source, targetCurrency).all { Currency.getInstance(it).defaultFractionDigits in 0..3 }
    }.getOrDefault(false)
    if (!supportedCurrencies) {
        Text(stringResource(R.string.claim_fx_unavailable), color = MaterialTheme.colorScheme.error)
        return
    }
    Text(stringResource(R.string.claim_fx_reference, review.reference), style = MaterialTheme.typography.bodySmall)
    Text(stringResource(if (review.confirmed) R.string.claim_fx_confirmed else R.string.claim_fx_unconfirmed), style = MaterialTheme.typography.bodySmall)
    Text(stringResource(R.string.claim_fx_ratio, formatMoney(review.denominator.toInt(), source), formatMoney(review.numerator.toInt(), targetCurrency)), style = MaterialTheme.typography.bodySmall)
    review.convertedMinor?.let { Text(stringResource(R.string.claim_fx_converted, formatMoney(it, targetCurrency)), style = MaterialTheme.typography.bodySmall) }
}
