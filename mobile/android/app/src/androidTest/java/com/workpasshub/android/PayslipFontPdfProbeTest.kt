package com.workpasshub.android

import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.workpasshub.android.ui.payroll.PayslipOfflineFonts
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/** Opt-in synthetic font comparison. The system print UI must be saved while this test waits. */
@RunWith(AndroidJUnit4::class)
class PayslipFontPdfProbeTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()

    @Test fun openSyntheticPrint() {
        val args = InstrumentationRegistry.getArguments()
        assumeTrue(args.getString("payslipFontProbe") == "true")
        val systemFont = args.getString("font") == "system"
        val disableOptionalLigatures = args.getString("optionalLigatures") == "off"
        val ready = CountDownLatch(1)
        val base = "<html><head><meta charset='utf-8'></head><body><h1>Payslip / ஊதிய விவரம்</h1><p>SGD 1,500.00</p></body></html>"
        val fontHtml = if (systemFont) base else PayslipOfflineFonts.apply(compose.activity, base)
        val html = if (disableOptionalLigatures) fontHtml.replace(
            "</head>",
            "<style>body{font-variant-ligatures:none;font-feature-settings:'liga' 0,'clig' 0}</style></head>",
        ) else fontHtml
        compose.activity.runOnUiThread {
            val view = WebView(compose.activity)
            view.settings.javaScriptEnabled = false
            view.settings.blockNetworkLoads = true
            view.webViewClient = object : WebViewClient() {
                override fun onPageFinished(v: WebView, url: String?) {
                    val manager = requireNotNull(compose.activity.activityPrintService())
                    manager.print("Synthetic Font Probe", v.createPrintDocumentAdapter("Synthetic Font Probe"), null)
                    ready.countDown()
                }
            }
            view.loadDataWithBaseURL(null, html, "text/html", "UTF-8", null)
        }
        assertTrue("Print did not start", ready.await(60, TimeUnit.SECONDS))
        Thread.sleep(90000)
    }
}
