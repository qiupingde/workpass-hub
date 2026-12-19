package com.workpasshub.android

import com.workpasshub.android.data.LeaveCalendarTeam
import com.workpasshub.android.i18n.configuredText
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Test

class TeamNameTranslationTest {
    private val json = Json { ignoreUnknownKeys = true }
    @Test fun configuredTeamNamesUseLocaleAndLegacyFallback() {
        val team = json.decodeFromString<LeaveCalendarTeam>("""{"id":"t","name":"Original","nameTranslations":{"zh":"中文团队","en":"English team"}}""")
        assertEquals("中文团队", configuredText(team.name, team.nameTranslations, "zh-SG"))
        assertEquals("English team", configuredText(team.name, team.nameTranslations, "en"))
        assertEquals("Original", configuredText(team.name, team.nameTranslations, "ta"))
        val legacy = json.decodeFromString<LeaveCalendarTeam>("""{"id":"t","name":"Original"}""")
        assertEquals("Original", configuredText(legacy.name, legacy.nameTranslations, "zh"))
    }
}
