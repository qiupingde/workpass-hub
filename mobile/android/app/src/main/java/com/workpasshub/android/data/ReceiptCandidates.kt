package com.workpasshub.android.data

import java.math.BigDecimal
import java.time.LocalDate
import java.util.Locale

internal data class ReceiptTotalCandidate(val amount: String, val currency: String?)
internal data class ReceiptCandidates(val dates: List<String>, val totals: List<ReceiptTotalCandidate>, val numbers: List<String>)

// Untrusted text yields candidates only; never log, persist or auto-confirm it.
internal fun receiptCandidates(text: String): ReceiptCandidates {
    require(text.length <= 20_000)
    val dates = mutableListOf<String>()
    val totals = mutableListOf<ReceiptTotalCandidate>()
    val numbers = mutableListOf<String>()
    val currencies = setOf("SGD", "USD", "MYR", "BDT", "THB", "INR", "MMK", "CNY", "JPY", "EUR", "GBP", "AUD")
    val datePattern = Regex("^(?:transaction\\s+)?date\\s*[:#-]\\s*(\\d{4}-\\d{2}-\\d{2}|\\d{2}/\\d{2}/\\d{4})\\s*$", RegexOption.IGNORE_CASE)
    val numberPattern = Regex("^(?:receipt|invoice)\\s*(?:no\\.?|number|#)\\s*[:#-]?\\s*([A-Za-z0-9][A-Za-z0-9./-]{0,99})\\s*$", RegexOption.IGNORE_CASE)
    val totalPattern = Regex("^(?:grand\\s+total|total(?:\\s+(?:amount|due))?|amount\\s+due)\\s*[:=]?\\s+(.+)$", RegexOption.IGNORE_CASE)
    val amountPattern = Regex("^(?:([A-Z]{3})\\s+)?(\\d[\\d.,]*)(?:\\s+([A-Z]{3}))?$")
    fun date(value: String): String? {
        val normalized = if ('/' in value) {
            val (a, b, year) = value.split('/')
            val x = a.toInt(); val y = b.toInt()
            val day = if (x > 12 && y in 1..12) x else if (y > 12 && x in 1..12) y else return null
            val month = if (x > 12 && y in 1..12) y else x
            "%s-%02d-%02d".format(Locale.ROOT, year, month, day)
        } else value
        return runCatching { LocalDate.parse(normalized).toString().takeIf { it == normalized } }.getOrNull()
    }
    fun amount(value: String): String? {
        val normalized = when {
            value.matches(Regex("^\\d{1,9}(?:\\.\\d{1,2})?$")) -> value
            value.matches(Regex("^\\d{1,9},\\d{1,2}$")) -> value.replace(',', '.')
            value.matches(Regex("^\\d{1,3}(?:,\\d{3})+\\.\\d{1,2}$")) -> value.replace(",", "")
            value.matches(Regex("^\\d{1,3}(?:\\.\\d{3})+,\\d{1,2}$")) -> value.replace(".", "").replace(',', '.')
            else -> return null
        }
        if (normalized.substringBefore('.').length > 9 || BigDecimal(normalized) <= BigDecimal.ZERO) return null
        return normalized
    }
    text.lineSequence().take(300).forEach { raw ->
        val line = raw.trim()
        if (line.length > 200) return@forEach
        datePattern.matchEntire(line)?.groupValues?.get(1)?.let(::date)?.let(dates::add)
        numberPattern.matchEntire(line)?.groupValues?.get(1)?.let(numbers::add)
        val payload = totalPattern.matchEntire(line)?.groupValues?.get(1)?.trim() ?: return@forEach
        val match = amountPattern.matchEntire(payload) ?: return@forEach
        val before = match.groupValues[1]; val after = match.groupValues[3]
        if (before.isNotEmpty() && after.isNotEmpty()) return@forEach
        val currency = (before.ifEmpty { after }).ifEmpty { null }
        if (currency != null && currency !in currencies) return@forEach
        amount(match.groupValues[2])?.let { totals.add(ReceiptTotalCandidate(it, currency)) }
    }
    return ReceiptCandidates(dates.distinct().take(10), totals.distinct().take(10), numbers.distinct().take(10))
}
