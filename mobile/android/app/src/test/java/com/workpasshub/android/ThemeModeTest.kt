package com.workpasshub.android

import com.workpasshub.android.ui.ThemeMode
import org.junit.Assert.*
import org.junit.Test

class ThemeModeTest {
    @Test fun unknownOrMissingSavedPreferenceFollowsSystem() {
        listOf(null, "", "DARK", "unknown", "0").forEach { assertEquals(ThemeMode.SYSTEM, ThemeMode.fromStored(it)) }
    }

    @Test fun everySavedChoiceRestoresWithoutRelyingOnEnumOrdinal() {
        assertEquals("system", ThemeMode.SYSTEM.storedValue)
        assertEquals("light", ThemeMode.LIGHT.storedValue)
        assertEquals("dark", ThemeMode.DARK.storedValue)
        ThemeMode.entries.forEach { assertEquals(it, ThemeMode.fromStored(it.storedValue)) }
    }

    @Test fun explicitModesOverrideBothSystemAppearances() {
        listOf(false, true).forEach { system ->
            assertFalse(ThemeMode.LIGHT.isDark(system))
            assertTrue(ThemeMode.DARK.isDark(system))
        }
    }

    @Test fun systemModeTracksNightConfigurationInBothDirections() {
        assertFalse(ThemeMode.SYSTEM.isDark(false))
        assertTrue(ThemeMode.SYSTEM.isDark(true))
        assertFalse(ThemeMode.SYSTEM.isDark(false))
    }
}
