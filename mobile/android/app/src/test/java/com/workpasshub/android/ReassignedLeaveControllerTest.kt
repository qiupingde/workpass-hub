package com.workpasshub.android

import com.workpasshub.android.data.ReassignedLeaveApprover
import com.workpasshub.android.data.ReassignedLeaveItem
import com.workpasshub.android.data.ReassignedLeavePage
import com.workpasshub.android.data.entitlement.EntitlementIdentity
import com.workpasshub.android.ui.ReassignedLeaveController
import com.workpasshub.android.ui.showReassignedSection
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test
import java.io.IOException

class ReassignedLeaveControllerTest {
    private fun identity(company: String = "company") = EntitlementIdentity("https://test.invalid", "reviewer", company, "membership", null, "hr", listOf("leave.approve"))
    private fun page(cursor: String? = null) = ReassignedLeavePage(listOf(ReassignedLeaveItem(
        id = "request", personId = "person", personName = "Synthetic", leaveType = "annual", startOn = "2030-01-07", endOn = "2030-01-07", reason = "test", version = 2, durationMinutes = 480, policyName = "Annual", currentStep = 1, stepCount = 1, approvers = listOf(ReassignedLeaveApprover("reviewer", "Reviewer", "pending"))
    )), cursor)

    @Test fun exactRequestIsPreservedOnRefreshAndRejectsUnrelatedResponse() = runBlocking {
        var target: String? = null
        var respondWithWrongId = false
        val controller = ReassignedLeaveController(CoroutineScope(coroutineContext), { identity() }, { true },
            { _, _, cursor, id ->
                assertNull(cursor); target = id
                if (respondWithWrongId) page().copy(items = page().items.map { it.copy(id = "other") }) else page()
            }, { _, _, _, _, _ -> }, {}, {})
        controller.open("request")!!.join()
        assertEquals("request", target)
        assertEquals("request", controller.state.value?.page?.items?.single()?.id)
        controller.refresh()!!.join(); assertEquals("request", target)
        respondWithWrongId = true
        controller.refresh()!!.join()
        assertEquals(ReassignedLeaveController.Problem.READ, controller.state.value?.problem)
        assertNull(controller.state.value?.page)
        controller.clear()
    }

    @Test fun capabilityLookupFailureShowsRetryInsteadOfHidingSection() = runBlocking {
        var attempts = 0
        val controller = ReassignedLeaveController(CoroutineScope(coroutineContext), { identity() },
            { attempts++; if (attempts == 1) throw IOException("offline") else true },
            { _, _, _, _ -> page() }, { _, _, _, _, _ -> }, {}, {})
        assertFalse(showReassignedSection(controller.state.value))
        controller.open()!!.join()
        assertEquals(ReassignedLeaveController.Problem.READ, controller.state.value?.problem)
        assertTrue(showReassignedSection(controller.state.value))
        controller.refresh()!!.join()
        assertNull(controller.state.value?.problem)
        assertTrue(showReassignedSection(controller.state.value))
        assertEquals(1, controller.state.value?.page?.items?.size)
        controller.clear()
        val disabled = ReassignedLeaveController(CoroutineScope(coroutineContext), { identity() },
            { false }, { _, _, _, _ -> error("disabled capability must not read") }, { _, _, _, _, _ -> }, {}, {})
        disabled.open()!!.join()
        assertFalse(showReassignedSection(disabled.state.value))
        disabled.clear()
    }

    @Test fun failedReviewRequiresExplicitRefreshAndCannotRepeatStaleDecision() = runBlocking {
        var calls = 0
        val controller = ReassignedLeaveController(CoroutineScope(coroutineContext), { identity() }, { true }, { _, _, _, _ -> page() },
            { _, _, _, _, _ -> calls++; throw IOException("response lost") }, {}, {})
        controller.open()!!.join()
        assertEquals(1, controller.state.value?.page?.items?.size)
        controller.decide("request", 2, "approved", "done")!!.join()
        assertEquals(ReassignedLeaveController.Problem.RESULT_UNKNOWN, controller.state.value?.problem)
        assertNull(controller.state.value?.page)
        assertNull(controller.decide("request", 2, "approved", "done"))
        assertEquals(1, calls)
        controller.refresh()!!.join()
        assertNull(controller.state.value?.problem)
        assertEquals(1, controller.state.value?.page?.items?.size)
        controller.clear()
    }

    @Test fun companyChangeDiscardsLateResponseAndDisabledCapabilityDoesNotRead() = runBlocking {
        var current = identity()
        val entered = CompletableDeferred<Unit>()
        val delayed = CompletableDeferred<ReassignedLeavePage>()
        val controller = ReassignedLeaveController(CoroutineScope(coroutineContext), { current }, { true },
            { _, _, _, _ -> entered.complete(Unit); delayed.await() }, { _, _, _, _, _ -> }, {}, {})
        val pending = controller.open()!!
        entered.await()
        current = identity("other-company")
        delayed.complete(page())
        pending.join()
        assertNull(controller.state.value)
        var reads = 0
        val disabled = ReassignedLeaveController(CoroutineScope(coroutineContext), { current }, { false },
            { _, _, _, _ -> reads++; page() }, { _, _, _, _, _ -> }, {}, {})
        disabled.open()!!.join()
        assertEquals(0, reads)
        assertFalse(disabled.state.value!!.available)
        disabled.clear()
    }

    @Test fun invalidNextPageClearsStaleItemsAndRequiresRefresh() = runBlocking {
        val controller = ReassignedLeaveController(CoroutineScope(coroutineContext), { identity() }, { true },
            { _, _, cursor, _ -> page(if (cursor == null) "next" else cursor) }, { _, _, _, _, _ -> }, {}, {})
        controller.open()!!.join()
        controller.next()!!.join()
        assertNull(controller.state.value?.page)
        assertEquals(ReassignedLeaveController.Problem.READ, controller.state.value?.problem)
        controller.refresh()!!.join()
        assertNull(controller.state.value?.problem)
        assertEquals(1, controller.state.value?.page?.items?.size)
        controller.clear()
    }
}
