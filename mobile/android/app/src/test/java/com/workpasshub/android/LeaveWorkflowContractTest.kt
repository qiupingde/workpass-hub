package com.workpasshub.android

import com.workpasshub.android.data.*
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.*
import okhttp3.CookieJar
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.Assert.*
import org.junit.Test

class LeaveWorkflowContractTest {
    private val json = Json { ignoreUnknownKeys = true }
    private val draft = LeaveDraft(policyId = "policy-a", startOn = "2026-11-03", endOn = "2026-11-03", reason = "Study", idempotencyKey = "same-request")
    private val fingerprint = "f".repeat(64)
    private val match = """{"routeIndex":2,"routeName":"Operations review","fallback":false,"mode":"any","conditions":[{"field":"leaveType","values":["annual"],"actual":["annual"],"matched":true},{"field":"departmentId","values":["department-a"],"actual":[],"matched":false},{"field":"role","values":["employee"],"actual":["employee"],"matched":true}]}"""
    private val preview = """{"managed":true,"canSubmit":true,"policyId":"policy-a","durationMinutes":480,"routeName":"Operations review","workflowId":"workflow-a","workflowRevision":4,"workflowMatch":$match,"previewFingerprint":"$fingerprint","stages":[{"index":1,"name":"Supervisor","mode":"any","status":"current","approvers":[{"userId":"reviewer-a","name":"Supervisor A","decision":"pending"}]},{"index":2,"name":"HR","mode":"all","status":"waiting","approvers":[{"userId":"reviewer-b","name":"HR B","decision":"pending"}]}]}"""

    @Test fun oldPreviewAndSavedRequestRemainReadableWithoutWorkflowMatch() {
        val oldPreview = json.decodeFromString<LeavePreview>("""{"managed":true,"canSubmit":true,"durationMinutes":480,"routeName":"Existing route","stages":[]}""")
        oldPreview.validateFor(draft)
        assertNull(oldPreview.workflowMatch)
        assertNull(oldPreview.previewFingerprint)
        assertEquals("Existing route", oldPreview.routeName)
        val oldRequest = json.decodeFromString<LeaveRequest>("""{"id":"leave-a","personId":"person-a","leaveType":"annual","startOn":"2026-11-03","endOn":"2026-11-03","reason":"Study","status":"pending","version":1,"managed":true,"workflowRevision":3,"currentStep":1,"stepCount":1}""")
        assertNull(oldRequest.workflowMatch)
        assertNull(oldRequest.routeName)
        assertEquals(3, oldRequest.workflowRevision)
        assertEquals(1, oldRequest.currentStep)
        assertFalse(oldRequest.canReview)
    }

    @Test fun serverAnyMatchCanContainAnUnmatchedConditionWithoutClientRerouting() {
        val value = json.decodeFromString<LeavePreview>(preview)
        value.validateFor(draft)
        val selected = requireNotNull(value.workflowMatch)
        assertEquals(2, selected.routeIndex)
        assertEquals("Operations review", selected.routeName)
        assertFalse(selected.fallback)
        assertEquals("any", selected.mode)
        assertFalse(selected.conditions[1].matched)
        assertTrue(selected.conditions[1].actual.isEmpty())
        assertEquals(listOf("employee"), selected.conditions[2].actual)
        assertTrue(value.canSubmit)
        assertEquals(listOf("current", "waiting"), value.stages.map { it.status })
        assertEquals(fingerprint, value.previewFingerprint)
    }

    @Test fun managedListPreservesFrozenRouteAndIntermediateProgressWithoutGrantingReview() {
        val row = json.decodeFromString<LeaveRequest>("""{"id":"leave-a","personId":"person-a","leaveType":"annual","startOn":"2026-11-03","endOn":"2026-11-03","reason":"Study","status":"pending","version":2,"managed":true,"workflowRevision":4,"routeName":"Operations review","workflowMatch":$match,"currentStep":2,"stepCount":2,"canReview":false,"stages":[{"index":1,"name":"Supervisor","mode":"any","status":"completed","approvers":[{"userId":"reviewer-a","name":"Supervisor A","decision":"approved"}]},{"index":2,"name":"HR","mode":"all","status":"current","approvers":[{"userId":"reviewer-b","name":"HR B","decision":"pending"}]}]}""")
        assertEquals("Operations review", row.routeName)
        assertEquals(2, row.workflowMatch?.routeIndex)
        assertEquals(2, row.currentStep)
        assertEquals("pending", row.status)
        assertEquals("approved", row.stages[0].approvers.single().decision)
        assertFalse(row.canReview)
        assertFalse(row.canCancel)
        assertEquals(row.workflowMatch, json.decodeFromString<LeaveRequest>(json.encodeToString(row)).workflowMatch)
    }

    @Test fun defaultRouteAndFutureConditionFieldsAreRetainedAsServerFacts() {
        val fallback = json.decodeFromString<LeaveWorkflowMatch>("""{"routeIndex":3,"routeName":"Default HR","fallback":true,"mode":"all","conditions":[{"field":"leaveType","values":[],"actual":["sick"],"matched":true}]}""")
        fallback.validate()
        assertTrue(fallback.fallback)
        assertTrue(fallback.conditions.single().values.isEmpty())
        val future = fallback.copy(fallback = false, conditions = listOf(LeaveWorkflowCondition("futureAttribute", listOf("value-a"), listOf("value-a"), true)))
        future.validate()
        assertEquals("futureAttribute", future.conditions.single().field)
    }

    @Test fun malformedOrConflictingRouteSummaryIsRejectedWithoutWeakeningOldCompatibility() {
        val value = json.decodeFromString<LeavePreview>(preview)
        val selected = requireNotNull(value.workflowMatch)
        listOf(
            value.copy(workflowMatch = selected.copy(routeIndex = 0)),
            value.copy(workflowMatch = selected.copy(routeName = "")),
            value.copy(workflowMatch = selected.copy(mode = "client-choice")),
            value.copy(routeName = "Different route"),
            value.copy(workflowMatch = selected.copy(conditions = listOf(LeaveWorkflowCondition("", matched = true)))),
        ).forEach { malformed ->
            assertEquals("invalid_response", runCatching { malformed.validateFor(draft) }.exceptionOrNull()?.message)
        }
    }

    @Test fun previewFingerprintTravelsUnchangedButApplicantFactsAndRouteChoicesNeverDo() = runBlocking {
        MockWebServer().use { server ->
            server.start(java.net.InetAddress.getByName("127.0.0.1"), 0)
            val api = WorkPassApi("http://127.0.0.1:${server.port}/", CookieJar.NO_COOKIES)
            server.enqueue(MockResponse().setBody("""{"code":0,"data":$preview}"""))
            val value = api.previewLeave("company-a", draft)
            value.validateFor(draft)
            val read = server.takeRequest()
            assertEquals("GET", read.method)
            assertEquals("/api/hr/leave-management", read.requestUrl?.encodedPath)
            assertNull(read.requestUrl?.queryParameter("personId"))
            assertNull(read.requestUrl?.queryParameter("reason"))
            server.enqueue(MockResponse().setBody("""{"code":0,"data":{}}"""))
            api.leaveCommand("company-a", "submit", draft.submission(value.funding?.fingerprint, value.previewFingerprint))
            val write = server.takeRequest()
            assertEquals("POST", write.method)
            assertEquals("/api/hr/mobile/leave", write.requestUrl?.encodedPath)
            val body = json.parseToJsonElement(write.body.readUtf8()).jsonObject
            assertEquals("company-a", body["companyId"]?.jsonPrimitive?.content)
            assertEquals("submit", body["action"]?.jsonPrimitive?.content)
            val data = body.getValue("data").jsonObject
            assertEquals(fingerprint, data["previewFingerprint"]?.jsonPrimitive?.content)
            assertEquals("same-request", data["idempotencyKey"]?.jsonPrimitive?.content)
            assertEquals(setOf("leaveType", "startOn", "endOn", "policyId", "unit", "reason", "idempotencyKey", "previewFingerprint"), data.keys)
            listOf("personId", "role", "departmentId", "positionId", "groupId", "customRoleId", "routeName", "routeIndex", "workflowMatch", "conditions", "approvers").forEach {
                assertFalse("Server-owned field must not be submitted: $it", data.containsKey(it))
            }
        }
    }
}
