package com.workpasshub.android

import com.workpasshub.android.data.RosterSelectedSource
import com.workpasshub.android.i18n.configuredText
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Test

class RosterSourceTranslationTest {
 @Test fun frozenSourceNamesUseLocaleAndLegacyFallback() {
  val json=Json { ignoreUnknownKeys=true }
  val source=json.decodeFromString<RosterSelectedSource>("""{"recordType":"plan_item","id":"i","version":1,"kind":"team","label":"Original","labelTranslations":{"en":"Old team","zh":"旧团队"}}""")
  assertEquals("旧团队",configuredText(source.label,source.labelTranslations,"zh-SG"))
  assertEquals("Old team",configuredText(source.label,source.labelTranslations,"en"))
  assertEquals("Original",configuredText(source.label,source.labelTranslations,"bn"))
  val legacy=json.decodeFromString<RosterSelectedSource>("""{"recordType":"plan_item","id":"i","version":1,"kind":"team","label":"Original"}""")
  assertEquals("Original",configuredText(legacy.label,legacy.labelTranslations,"zh"))
 }
}
