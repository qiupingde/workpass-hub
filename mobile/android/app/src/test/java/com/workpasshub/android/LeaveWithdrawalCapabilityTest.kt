package com.workpasshub.android

import com.workpasshub.android.data.WorkPassApi
import kotlinx.coroutines.runBlocking
import okhttp3.CookieJar
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.Assert.*
import org.junit.Test
import java.net.InetAddress

class LeaveWithdrawalCapabilityTest {
    @Test fun discoveryRejectsIdentityMismatchAndSupportsLegacyServers() = runBlocking {
        MockWebServer().use { server ->
            server.start(InetAddress.getByName("127.0.0.1"), 0)
            val api = WorkPassApi("http://127.0.0.1:${server.port}/", CookieJar.NO_COOKIES)
            fun response(data: String) = MockResponse().setResponseCode(200).setBody("""{"code":0,"data":$data}""")
            server.enqueue(response("""{"items":[]}"""))
            assertFalse(api.leaveWithdrawalRecoveryAvailable("c", "u", "p"))
            server.enqueue(MockResponse().setResponseCode(404).setBody("{}"))
            assertFalse(api.leaveWithdrawalRecoveryAvailable("c", "u", "p"))
            server.enqueue(response("""{"withdrawalRecoveryVersion":1,"companyId":"c","userId":"u","personId":"p"}"""))
            assertTrue(api.leaveWithdrawalRecoveryAvailable("c", "u", "p"))
            server.enqueue(response("""{"withdrawalRecoveryVersion":1,"companyId":"other","userId":"u","personId":"p"}"""))
            assertTrue(runCatching { api.leaveWithdrawalRecoveryAvailable("c", "u", "p") }.isFailure)
            server.enqueue(response("""{"withdrawalRecoveryVersion":"1","companyId":"c","userId":"u","personId":"p"}"""))
            assertTrue(runCatching { api.leaveWithdrawalRecoveryAvailable("c", "u", "p") }.isFailure)
        }
    }
}
