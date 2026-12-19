package com.workpasshub.android.ui.payroll

import com.workpasshub.android.i18n.AppLanguageRuntime
import com.workpasshub.android.data.payroll.PayrollWindowPeriod
import java.time.Instant
import java.time.LocalDate
import java.time.YearMonth
import java.time.ZoneId
import java.time.chrono.IsoChronology
import java.time.format.DateTimeFormatter
import java.time.format.DecimalStyle
import java.time.format.FormatStyle
import java.util.Locale

/** Display only: API dates, amounts and payment states are never changed by these formatters. */
internal object PayrollDateDisplay {
    /** V1 manual records and V2 legacy months only contain a posting month. */
    fun coverageUnknown(mode: String, window: PayrollWindowPeriod?): Boolean =
        window?.kind == "legacy_month" || (window == null && mode == "legacy_manual")
    /** A business date is a calendar date, never an instant in the device or company time zone. */
    fun date(iso: String?, languageTag: String = AppLanguageRuntime.currentTag()): String? =
        parseDate(iso)?.let { dateText(it, locale(languageTag)) }

    fun month(isoMonth: String?, languageTag: String = AppLanguageRuntime.currentTag()): String? =
        isoMonth?.let { value ->
            runCatching { YearMonth.parse(value) }.getOrNull()
                ?.takeIf { it.year in 1..9999 && it.toString() == value }
                ?.let { monthText(it, locale(languageTag)) }
        }

    /** Only an exact whole calendar month may be represented by its month name. */
    fun period(
        startOn: String?,
        endOn: String?,
        fullMonthAsMonth: Boolean = true,
        languageTag: String = AppLanguageRuntime.currentTag(),
    ): String? {
        val start = parseDate(startOn) ?: return null
        val end = parseDate(endOn) ?: return null
        if (end < start) return null
        return periodText(start, end, fullMonthAsMonth, locale(languageTag))
    }

    /** Requires the record's company/business zone; invalid zones never fall back to the device. */
    fun instant(
        epochMillis: Long?,
        zone: String,
        includeZone: Boolean = false,
        languageTag: String = AppLanguageRuntime.currentTag(),
    ): String? {
        val timestamp = epochMillis?.takeIf { it > 0 } ?: return null
        val zoned = runCatching { Instant.ofEpochMilli(timestamp).atZone(ZoneId.of(zone)) }.getOrNull()
            ?.takeIf { it.year in 1..9999 } ?: return null
        val locale = locale(languageTag)
        val text = dateText(zoned.toLocalDate(), locale) + " " + formatter("HH:mm", locale).format(zoned)
        if (!includeZone) return text
        val offset = if (zoned.offset.totalSeconds == 0) "UTC" else "UTC${zoned.offset.id}"
        return "$text (${zoned.zone.id}, $offset)"
    }

    /**
     * Compact only truly consecutive dates. Any invalid input makes the result unavailable rather
     * than silently dropping evidence. Sorting/deduplication affects this display summary only;
     * callers keep the original list for the expanded source view.
     */
    fun compactDates(
        isoDates: List<String>?,
        languageTag: String = AppLanguageRuntime.currentTag(),
    ): String? {
        if (isoDates.isNullOrEmpty()) return null
        val dates = isoDates.map { parseDate(it) ?: return null }.distinct().sorted()
        val locale = locale(languageTag)
        val groups = mutableListOf<String>()
        var start = dates.first()
        var end = start
        for (date in dates.drop(1)) {
            if (date == end.plusDays(1)) end = date
            else {
                groups += periodText(start, end, false, locale)
                start = date
                end = date
            }
        }
        groups += periodText(start, end, false, locale)
        return groups.joinToString(" · ")
    }

    private fun parseDate(value: String?): LocalDate? = value?.let {
        runCatching { LocalDate.parse(it) }.getOrNull()
            ?.takeIf { date -> date.year in 1..9999 && date.toString() == value }
    }

    private fun locale(languageTag: String): Locale {
        val requested = Locale.forLanguageTag(languageTag.replace('_', '-'))
        val supported = requested.takeIf { it.language in setOf("en", "zh", "bn", "ms", "th", "hi", "my", "ta") }
            ?: Locale.ENGLISH
        // ISO chronology and Gregorian locale data both prevent Thai Buddhist payroll years.
        // Keep business years/digits unambiguous while localizing month names and date order.
        return Locale.Builder().setLocale(supported).setUnicodeLocaleKeyword("ca", "gregory")
            .setUnicodeLocaleKeyword("nu", "latn").build()
    }

    private fun formatter(pattern: String, locale: Locale): DateTimeFormatter =
        DateTimeFormatter.ofPattern(pattern, locale).withChronology(IsoChronology.INSTANCE)
            .withDecimalStyle(DecimalStyle.STANDARD)

    private fun dateText(date: LocalDate, locale: Locale): String =
        DateTimeFormatter.ofLocalizedDate(FormatStyle.MEDIUM).withLocale(locale)
            .withChronology(IsoChronology.INSTANCE).withDecimalStyle(DecimalStyle.STANDARD).format(date)

    private fun monthText(month: YearMonth, locale: Locale): String =
        formatter(if (locale.language == "zh") "uuuu年M月" else "LLLL uuuu", locale).format(month)

    private fun periodText(start: LocalDate, end: LocalDate, fullMonthAsMonth: Boolean, locale: Locale): String {
        if (start == end) return dateText(start, locale)
        val sameMonth = YearMonth.from(start) == YearMonth.from(end)
        if (fullMonthAsMonth && sameMonth && start.dayOfMonth == 1 && end == YearMonth.from(end).atEndOfMonth()) {
            return monthText(YearMonth.from(start), locale)
        }
        // Chinese can omit a repeated year/month without changing the calendar boundary.
        if (sameMonth && locale.language == "zh") {
            return formatter("uuuu年M月d日", locale).format(start) + "—" + formatter("d日", locale).format(end)
        }
        // Full localized endpoints remain unambiguous across months, years and locale date order.
        return dateText(start, locale) + " — " + dateText(end, locale)
    }
}
