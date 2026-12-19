package com.workpasshub.android

import android.content.res.Configuration
import android.content.res.Resources
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.workpasshub.android.data.payroll.PayrollCurrentPayment
import com.workpasshub.android.data.payroll.PayrollDetail
import com.workpasshub.android.data.payroll.PayrollFrozenIdentity
import com.workpasshub.android.data.payroll.PayrollPeriod
import com.workpasshub.android.data.payroll.PayrollPublication
import com.workpasshub.android.data.payroll.PayrollTotals
import com.workpasshub.android.data.payroll.PayrollWindowPeriod
import com.workpasshub.android.i18n.InlineStrings
import com.workpasshub.android.ui.WorkPassTheme
import com.workpasshub.android.ui.payroll.PayrollDetailNavigation
import com.workpasshub.android.ui.payroll.PayrollOverviewCard
import com.workpasshub.android.ui.payroll.PayrollWindowPeriodRows
import com.workpasshub.android.ui.payroll.PayrollTab
import org.junit.After
import org.junit.Assert.*
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.util.Locale

/** Pure native composables and synthetic DTOs: no API client, session, journal, or business writes. */
@RunWith(AndroidJUnit4::class)
class PayrollReadabilityTest {
    @get:Rule val compose = createComposeRule()
    private lateinit var english: Resources
    private var previousResolver: ((Int, Array<out Any?>) -> String)? = null
    private val stressLabels = mutableMapOf<Int, String>()

    @Before fun isolateLabelResources() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val config = Configuration(context.resources.configuration).apply { setLocale(Locale.ENGLISH) }
        english = context.createConfigurationContext(config).resources
        previousResolver = InlineStrings.replaceResolverForTests { resource, arguments ->
            stressLabels[resource] ?: if (arguments.isEmpty()) english.getString(resource) else english.getString(resource, *arguments)
        }
    }

    @After fun restoreLabelResources() { InlineStrings.replaceResolverForTests(previousResolver) }

    @Composable private fun Viewport(widthDp: Int = 320, fontScale: Float = 1.3f, dark: Boolean = false, content: @Composable () -> Unit) {
        val configuration = Configuration(LocalConfiguration.current).apply {
            screenWidthDp = widthDp
            this.fontScale = fontScale
        }
        val density = Density(LocalDensity.current.density, fontScale)
        CompositionLocalProvider(LocalConfiguration provides configuration, LocalDensity provides density) {
            WorkPassTheme {
                // Retain production typography while exercising both color schemes without changing preferences.
                MaterialTheme(colorScheme = if (dark) darkColorScheme() else lightColorScheme()) {
                    // Match PayrollDetails' 20dp horizontal list padding as well as the card's own padding.
                    Column(Modifier.width(widthDp.dp).fillMaxHeight().testTag("payroll-test-viewport").verticalScroll(rememberScrollState()).padding(horizontal = 20.dp)) {
                        content()
                    }
                }
            }
        }
    }

    private fun assertLabeledAmount(label: String, amount: String) {
        val labelNode = compose.onNode(hasText(label) and !hasTestTag("payroll-payment-status"), useUnmergedTree = true)
        labelNode.performScrollTo().assertIsDisplayed()
        labelNode.onParent().assert(hasAnyDescendant(hasText(amount)))
        if (compose.onAllNodesWithText(amount, useUnmergedTree = true).fetchSemanticsNodes().size == 1) {
            val amountNode = compose.onNodeWithText(amount, useUnmergedTree = true).performScrollTo().assertIsDisplayed()
            labelNode.assertIsDisplayed()
            val labelBounds = labelNode.fetchSemanticsNode().boundsInRoot
            val amountBounds = amountNode.fetchSemanticsNode().boundsInRoot
            val pixelsPerDp = compose.onNodeWithTag("payroll-test-viewport").fetchSemanticsNode().boundsInRoot.width / 320f
            val gap = amountBounds.top - labelBounds.bottom
            assertTrue("The amount must follow its own label, rather than another ledger label", gap >= -1f && gap <= 12f * pixelsPerDp)
        }
    }

    private fun assertTextFullyLaidOut(value: String, requireWrapping: Boolean = false) {
        val node = compose.onNodeWithText(value, useUnmergedTree = true).performScrollTo().assertIsDisplayed()
        val layouts = mutableListOf<TextLayoutResult>()
        node.performSemanticsAction(SemanticsActions.GetTextLayoutResult) { action -> assertTrue(action(layouts)) }
        val layout = layouts.single()
        assertEquals(value, layout.layoutInput.text.text)
        assertFalse("Text must not overflow its measured layout: $value; size=${layout.size}; " +
            "paragraph=${layout.multiParagraph.width}x${layout.multiParagraph.height}; " +
            "widthOverflow=${layout.didOverflowWidth}; heightOverflow=${layout.didOverflowHeight}; " +
            "lines=${layout.lineCount}; fontScale=${layout.layoutInput.density.fontScale}", layout.hasVisualOverflow)
        for (line in 0 until layout.lineCount) assertFalse("Text must not ellipsize", layout.isLineEllipsized(line))
        if (requireWrapping) assertTrue("The stress label should exercise multiple lines", layout.lineCount > 1)
        val bounds = node.fetchSemanticsNode().boundsInRoot
        val viewport = compose.onNodeWithTag("payroll-test-viewport").fetchSemanticsNode().boundsInRoot
        assertTrue("Text starts inside the viewport", bounds.left >= viewport.left - 1f)
        assertTrue("Text ends inside the viewport", bounds.right <= viewport.right + 1f)
    }

    @Test fun netPayIsSeparateFromPaidAndOutstanding() {
        val detail = syntheticDetail()
        compose.setContent { Viewport { PayrollOverviewCard(detail) } }
        assertLabeledAmount("Net pay", "SGD 1234.56")
        assertLabeledAmount("Paid", "SGD 234.56")
        assertLabeledAmount("Outstanding", "SGD 1000.00")
        compose.onNodeWithTag("payroll-payment-status").performScrollTo().assertTextEquals("Partially paid")
        compose.onNodeWithTag("payroll-record-status").performScrollTo().assertTextEquals("Approved · Published")
    }

    @Test fun legacyPayrollShowsPostingMonthAndUnknownCoverage() {
        val legacy = PayrollWindowPeriod("legacy_month", null, "2026-11-01", "2026-11-30", "2026-11", null, listOf("2026-11"), "Asia/Singapore", null)
        val detail = mutableStateOf(syntheticDetail().copy(mode = "legacy_manual", windowPeriod = legacy))
        compose.setContent { Viewport { PayrollOverviewCard(detail.value); PayrollWindowPeriodRows(legacy) } }
        compose.onNodeWithTag("payroll-period").assertTextContains("Posting month:", substring = true)
        compose.onNodeWithTag("payroll-window-coverage").performScrollTo().assertTextEquals("Coverage: Not recorded")
        compose.onNodeWithText("Legacy manual payroll").performScrollTo().assertExists()
        compose.onAllNodesWithText("Natural months:", substring = true).assertCountEquals(0)
        compose.runOnIdle { detail.value = detail.value.copy(windowPeriod = null) }
        compose.onNodeWithTag("payroll-period").assertTextContains("Posting month:", substring = true)
        compose.onAllNodesWithText("Coverage: Not recorded").assertCountEquals(2)
    }

    @Test fun unpaidPartialPaidNotPayableUnavailableAndVoidRemainDistinct() {
        val base = syntheticDetail()
        val displayed = mutableStateOf(base)
        compose.setContent { Viewport { PayrollOverviewCard(displayed.value) } }
        val cases = listOf(
            Triple("unpaid", "Unpaid", 0L to 123456L),
            Triple("partially_paid", "Partially paid", 23456L to 100000L),
            Triple("paid", "Paid", 123456L to 0L),
            Triple("not_payable", "Not currently payable", 0L to 0L),
        )
        for ((status, label, amounts) in cases) {
            compose.runOnIdle {
                displayed.value = base.copy(
                    status = if (status == "not_payable") "draft" else "approved",
                    publicationStatus = if (status == "not_payable") "unpublished" else "published",
                    approvedAt = if (status == "not_payable") null else base.approvedAt,
                    publicationId = if (status == "not_payable") null else base.publicationId,
                    publicationVersion = if (status == "not_payable") null else base.publicationVersion,
                    publishedAt = if (status == "not_payable") null else base.publishedAt,
                    publication = if (status == "not_payable") null else base.publication,
                    currentPayment = base.currentPayment.copy(status = status, paidCents = amounts.first,
                        outstandingCents = amounts.second, availableToPayCents = amounts.second, bankReservedCents = 0),
                )
            }
            compose.onNodeWithTag("payroll-payment-status").performScrollTo().assertTextEquals(label)
            assertLabeledAmount("Net pay", "SGD 1234.56")
            assertLabeledAmount("Paid", when (amounts.first) { 0L -> "SGD 0.00"; 23456L -> "SGD 234.56"; else -> "SGD 1234.56" })
            assertLabeledAmount("Outstanding", when (amounts.second) { 0L -> "SGD 0.00"; 100000L -> "SGD 1000.00"; else -> "SGD 1234.56" })
            compose.onNodeWithTag("payroll-settlement-unavailable").assertDoesNotExist()
            if (status == "not_payable") {
                compose.onNodeWithTag("payroll-record-status").performScrollTo().assertTextEquals("Draft · Not published")
                compose.onNodeWithText("Draft amounts have not been approved.").performScrollTo().assertIsDisplayed()
            }
        }
        compose.runOnIdle {
            displayed.value = base.copy(currentPayment = PayrollCurrentPayment(1000, null, null, null, null, "unavailable", false, false),
                settlementRepresentation = "adjustments_v3")
        }
        compose.onNodeWithTag("payroll-settlement-unavailable").performScrollTo().assertTextEquals("Settlement information is unavailable.")
        compose.onNodeWithTag("payroll-payment-status").assertDoesNotExist()
        compose.onAllNodesWithText("SGD 0.00").assertCountEquals(0)
        compose.onNodeWithText("Outstanding").assertDoesNotExist()
        assertLabeledAmount("Net pay", "SGD 1234.56")

        compose.runOnIdle {
            displayed.value = base.copy(status = "void", publicationStatus = "withdrawn",
                publication = base.publication!!.copy(status = "withdrawn", withdrawnAt = 2000),
                currentPayment = base.currentPayment.copy(status = "not_payable", outstandingCents = 0, availableToPayCents = 0, bankReservedCents = 0))
        }
        compose.onNodeWithTag("payroll-record-status").performScrollTo().assertTextEquals("Voided history · Publication withdrawn")
        compose.onNodeWithTag("payroll-payment-status").performScrollTo().assertTextEquals("Not currently payable")
        assertLabeledAmount("Net pay", "SGD 1234.56")
        assertLabeledAmount("Paid", "SGD 234.56")
        assertLabeledAmount("Outstanding", "SGD 0.00")
    }

    @Test fun compactLargeTextWrapsLongLabelsWithoutClippingAmountsInEitherTheme() {
        val netLabel = "Net pay retained in this approved payroll record"
        val paidLabel = "Paid amount recorded by the current payment ledger"
        val outstandingLabel = "Outstanding amount still awaiting completed payment"
        stressLabels[R.string.inline_net_pay_3d1e0532] = netLabel
        stressLabels[R.string.inline_paid_4e7cda9d] = paidLabel
        stressLabels[R.string.inline_outstanding_579e44d1] = outstandingLabel
        val dark = mutableStateOf(false)
        val detail = syntheticDetail().let { it.copy(
            totals = PayrollTotals("SGD", 99999999, 0, 0, 99999999),
            currentPayment = it.currentPayment.copy(paidCents = 12345678, outstandingCents = 87654321, availableToPayCents = 87654321, bankReservedCents = 0),
        ) }
        compose.setContent { Viewport(widthDp = 320, fontScale = 1.3f, dark = dark.value) { PayrollOverviewCard(detail) } }
        for (isDark in listOf(false, true)) {
            compose.runOnIdle { dark.value = isDark }
            listOf(netLabel, paidLabel, outstandingLabel).forEach { assertTextFullyLaidOut(it, requireWrapping = true) }
            listOf("SGD 999999.99", "SGD 123456.78", "SGD 876543.21").forEach { assertTextFullyLaidOut(it) }
            assertLabeledAmount(netLabel, "SGD 999999.99")
            assertLabeledAmount(paidLabel, "SGD 123456.78")
            assertLabeledAmount(outstandingLabel, "SGD 876543.21")
        }
    }

    @Test fun secondaryNavigationKeepsEveryAuthorizedSectionReachableAndSelectsOnce() {
        val selected = mutableStateOf(PayrollTab.SUMMARY)
        val selections = mutableListOf<PayrollTab>()
        val detail = syntheticDetail().copy(windowPeriod = regularWindow())
        compose.setContent { Viewport { PayrollDetailNavigation(detail, selected.value, false) { selections += it; selected.value = it } } }
        compose.onNodeWithTag("payroll-tab-summary").assertIsSelected()
        compose.onNodeWithTag("payroll-tab-lines").performClick().assertIsSelected()
        compose.onNodeWithTag("payroll-tab-payments").performClick().assertIsSelected()
        val secondary = listOf(PayrollTab.SOURCES, PayrollTab.PROVENANCE, PayrollTab.SLICES,
            PayrollTab.ROUNDING, PayrollTab.DEFERRED, PayrollTab.ALLOCATIONS, PayrollTab.LEAVE)
        for (tab in secondary) {
            compose.onNodeWithTag(tabTag(tab)).assertDoesNotExist()
            val before = selections.size
            compose.onNodeWithTag("payroll-more").performScrollTo().performClick()
            compose.onNodeWithTag(tabTag(tab)).performScrollTo().assertIsDisplayed().performClick()
            compose.onNodeWithTag(tabTag(tab)).assertDoesNotExist()
            compose.runOnIdle { assertEquals(tab, selected.value); assertEquals(before + 1, selections.size); assertEquals(tab, selections.last()) }
            compose.onNodeWithTag("payroll-more").assertTextEquals(secondaryTitle(tab))
        }
        compose.onNodeWithTag("payroll-tab-summary").performScrollTo().performClick().assertIsSelected()
        compose.onNodeWithTag("payroll-more").assertTextEquals("Show calculation details")
    }

    @Test fun secondaryNavigationRespectsSourcePaymentAndWindowCapabilities() {
        val base = syntheticDetail()
        val detail = mutableStateOf(base.copy(canReadSources = false,
            currentPayment = base.currentPayment.copy(canOpenPaymentRecords = false)))
        val selections = mutableListOf<PayrollTab>()
        compose.setContent { Viewport { PayrollDetailNavigation(detail.value, PayrollTab.SUMMARY, false) { selections += it } } }
        compose.onNodeWithTag("payroll-tab-summary").assertExists()
        compose.onNodeWithTag("payroll-tab-lines").assertExists()
        compose.onNodeWithTag("payroll-tab-payments").assertDoesNotExist()
        compose.onNodeWithTag("payroll-more").performClick()
        listOf(PayrollTab.SOURCES, PayrollTab.PROVENANCE, PayrollTab.SLICES, PayrollTab.ROUNDING, PayrollTab.DEFERRED)
            .forEach { compose.onNodeWithTag(tabTag(it)).assertDoesNotExist() }
        compose.onNodeWithTag("payroll-tab-allocations").assertExists()
        compose.onNodeWithTag("payroll-tab-leave").performScrollTo().assertIsDisplayed()
        compose.onNodeWithText("Cancel").performClick()
        compose.runOnIdle { assertTrue(selections.isEmpty()); detail.value = base.copy(canReadSources = false, windowPeriod = regularWindow()) }
        compose.onNodeWithTag("payroll-tab-payments").assertExists()
        compose.onNodeWithTag("payroll-more").performClick()
        listOf(PayrollTab.SOURCES, PayrollTab.PROVENANCE, PayrollTab.SLICES).forEach { compose.onNodeWithTag(tabTag(it)).assertDoesNotExist() }
        compose.onNodeWithTag("payroll-tab-rounding").performScrollTo().assertIsDisplayed()
        compose.onNodeWithTag("payroll-tab-deferred").performScrollTo().assertIsDisplayed()
        compose.onNodeWithText("Cancel").performClick()
        compose.runOnIdle { detail.value = base }
        compose.onNodeWithTag("payroll-more").performClick()
        listOf(PayrollTab.SOURCES, PayrollTab.PROVENANCE, PayrollTab.SLICES).forEach { compose.onNodeWithTag(tabTag(it)).assertExists() }
        listOf(PayrollTab.ROUNDING, PayrollTab.DEFERRED).forEach { compose.onNodeWithTag(tabTag(it)).assertDoesNotExist() }
        compose.onNodeWithText("Cancel").performClick()
        compose.runOnIdle { assertTrue(selections.isEmpty()) }
    }

    @Test fun loadingDisablesPrimaryAndAlreadyOpenSecondaryNavigation() {
        val loading = mutableStateOf(false)
        val selections = mutableListOf<PayrollTab>()
        val detail = syntheticDetail().copy(windowPeriod = regularWindow())
        compose.setContent { Viewport { PayrollDetailNavigation(detail, PayrollTab.SUMMARY, loading.value) { selections += it } } }
        compose.onNodeWithTag("payroll-more").performClick()
        compose.runOnIdle { loading.value = true }
        compose.onNodeWithTag("payroll-tab-sources").assertIsNotEnabled()
        compose.onNodeWithTag("payroll-tab-leave").performScrollTo().assertIsNotEnabled()
        compose.onNodeWithText("Cancel").performClick()
        listOf("summary", "lines", "payments").forEach { compose.onNodeWithTag("payroll-tab-$it").assertIsNotEnabled() }
        compose.onNodeWithTag("payroll-more").assertIsNotEnabled()
        compose.runOnIdle { assertTrue(selections.isEmpty()); loading.value = false }
        compose.onNodeWithTag("payroll-more").performClick()
        compose.onNodeWithTag("payroll-tab-sources").performScrollTo().performClick()
        compose.runOnIdle { assertEquals(listOf(PayrollTab.SOURCES), selections) }
    }

    private fun tabTag(tab: PayrollTab) = "payroll-tab-${tab.name.lowercase(Locale.ROOT)}"
    private fun secondaryTitle(tab: PayrollTab) = when (tab) {
        PayrollTab.SOURCES -> "Sources"
        PayrollTab.PROVENANCE -> "Whole-day minutes"
        PayrollTab.SLICES -> "Actual-date slices"
        PayrollTab.ROUNDING -> "Rounding allocations"
        PayrollTab.DEFERRED -> "Allowances awaiting month end"
        PayrollTab.ALLOCATIONS -> "Advance allocations"
        PayrollTab.LEAVE -> "Leave balances at approval"
        else -> error("Not a secondary test case")
    }

    private fun regularWindow() = PayrollWindowPeriod("regular_window", "synthetic-window", "2026-11-01", "2026-11-30",
        "2026-11", "2026-12-05", listOf("2026-11"), "Asia/Singapore", "month_end")

    private fun syntheticDetail() = PayrollDetail(
        id = "synthetic-payroll", version = 1, mode = "source", personId = "synthetic-person", personName = "Synthetic employee",
        period = "2026-11", status = "approved", totals = PayrollTotals("SGD", 150000, 15444, 11100, 123456),
        approvedAt = 1000, publicationStatus = "published", publicationId = "synthetic-publication", publicationVersion = 1,
        publishedAt = 1000, acknowledgedAt = null, canOpenRecord = true, projection = "management", sourceCurrent = true,
        calculationId = "synthetic-calculation", calculationRevision = 1, sourceFingerprint = "synthetic-frozen-evidence",
        periodDetails = PayrollPeriod("2026-11", "2026-11-01", "2026-11-30", "Asia/Singapore"),
        frozenIdentity = PayrollFrozenIdentity("Synthetic company", "Synthetic employee", "SYN-1", null), leaveSnapshot = null,
        allocationCount = 1, paymentCount = 1,
        currentPayment = PayrollCurrentPayment(1000, 23456, 0, 100000, 100000, "partially_paid", false, true),
        publication = PayrollPublication("synthetic-publication", 1, 1, 1, "synthetic-payroll", "synthetic-calculation", "published", 1000, null, null, false, false),
        employeeNote = "", managementNote = null, intent = null, replacesPayrollId = null, replacedByPayrollId = null,
        lineCount = 1, sourceCount = 1, provenanceCount = 1, sliceCount = 1, issueCodes = emptyList(),
        canRefresh = false, canApprove = false, canAllocate = false, canVoid = false, canVoidAndReopen = false, canPublish = false, canReadSources = true,
    ).also { it.validate(it.id, it.personId, "management") }
}
