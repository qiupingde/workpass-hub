package com.workpasshub.android

import com.workpasshub.android.data.ServerAddress
import org.junit.Assert.*
import org.junit.Test

class ServerAddressTest {
    @Test fun releaseRequiresHttps() {
        assertEquals("example.com", ServerAddress.parse("https://example.com", false).host)
        assertThrows(IllegalArgumentException::class.java) { ServerAddress.parse("http://192.168.1.8:3000", false) }
    }
    @Test fun debugAllowsOnlyPrivateHttpHosts() {
        assertEquals(3000, ServerAddress.parse("http://10.0.2.2:3000", true).port)
        assertEquals("172.16.4.8", ServerAddress.parse("http://172.16.4.8", true).host)
        assertThrows(IllegalArgumentException::class.java) { ServerAddress.parse("http://example.com", true) }
        assertThrows(IllegalArgumentException::class.java) { ServerAddress.parse("http://172.32.4.8", true) }
    }
    @Test fun embeddedCredentialsAndRedirectPagePathsAreRejected() {
        listOf("https://user:password@example.com", "https://example.com/login", "https://example.com?next=x", "https://example.com#fragment").forEach { input ->
            assertThrows(IllegalArgumentException::class.java) { ServerAddress.parse(input, false) }
        }
    }
}
