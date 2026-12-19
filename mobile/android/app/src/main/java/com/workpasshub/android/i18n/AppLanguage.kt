package com.workpasshub.android.i18n

import java.util.Locale

/** Stable tags, independent of enum order and display translations. */
enum class AppLanguage(val tag: String) {
    SYSTEM("system"), ENGLISH("en"), CHINESE("zh"), BENGALI("bn"), MALAY("ms"),
    THAI("th"), HINDI("hi"), BURMESE("my"), TAMIL("ta");

    companion object {
        fun fromStored(value: String?): AppLanguage = entries.firstOrNull { it.tag == value } ?: SYSTEM

        fun effective(selected: AppLanguage, systemTags: List<String>): AppLanguage {
            if (selected != SYSTEM) return selected
            return systemTags.firstNotNullOfOrNull { tag ->
                val base = Locale.forLanguageTag(tag.replace('_', '-')).language
                entries.firstOrNull { it != SYSTEM && it.tag == base }
            } ?: ENGLISH
        }
    }
}

/** Application-bound resolver, read for every request without replacing clients or sessions. */
object AppLanguageRuntime {
    @Volatile private var resolver: (() -> String)? = null

    internal fun initialize(languageResolver: () -> String) { resolver = languageResolver }

    fun currentTag(): String = resolver?.invoke()
        ?: AppLanguage.effective(AppLanguage.SYSTEM, listOf(Locale.getDefault().toLanguageTag())).tag
}
