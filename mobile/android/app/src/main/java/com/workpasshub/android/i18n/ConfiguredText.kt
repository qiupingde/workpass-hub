package com.workpasshub.android.i18n

/** Missing translations use the tenant-authored original; no other tenant is consulted. */
fun configuredText(original: String, translations: Map<String, String>, languageTag: String = AppLanguageRuntime.currentTag()): String {
    val language = languageTag.replace('_', '-').substringBefore('-').lowercase()
    return translations[language]?.trim()?.takeIf { it.isNotEmpty() } ?: original
}
