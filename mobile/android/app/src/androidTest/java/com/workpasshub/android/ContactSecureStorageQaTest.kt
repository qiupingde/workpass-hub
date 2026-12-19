package com.workpasshub.android

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.workpasshub.android.data.SessionStore
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith

/** Keystore corruption must not silently erase an unresolved command. */
@RunWith(AndroidJUnit4::class)
class ContactSecureStorageQaTest {
    @Test fun strictReadPreservesCorruptCiphertext() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val name = "contact-storage-qa-isolated"
        context.deleteSharedPreferences(name)
        try {
            val store = SessionStore(context, name)
            store.putDurable("command", "synthetic")
            assertEquals("synthetic", store.getStrict("command"))
            val prefs = context.getSharedPreferences(name, android.content.Context.MODE_PRIVATE)
            assertTrue(prefs.edit().putString("command", "invalid ciphertext").commit())
            assertTrue(runCatching { store.getStrict("command") }.isFailure)
            assertEquals("invalid ciphertext", prefs.getString("command", null))
        } finally { context.deleteSharedPreferences(name) }
    }
}
