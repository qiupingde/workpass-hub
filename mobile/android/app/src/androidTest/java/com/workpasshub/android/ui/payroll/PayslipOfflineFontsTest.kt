package com.workpasshub.android.ui.payroll

import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import java.io.ByteArrayInputStream
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class PayslipOfflineFontsTest {
    @Test fun allPackagedScriptsLoadWithoutNetwork() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val context = instrumentation.targetContext
        val html = PayslipOfflineFonts.apply(context, """<!doctype html><html><head><meta charset="utf-8"></head><body>বাংলা မြန်မာ ไทย हिन्दी தமிழ் <b>বাংলা မြန်မာ ไทย हिन्दी தமிழ்</b></body></html>""")
        val pageLoaded = CountDownLatch(1)
        val intercepted = AtomicInteger()
        var view: WebView? = null
        try {
            instrumentation.runOnMainSync {
                view = WebView(context)
                view!!.settings.apply {
                    javaScriptEnabled = true // Test-only inspection; the production print view keeps this disabled.
                    domStorageEnabled = false
                    allowFileAccess = false
                    allowContentAccess = false
                    blockNetworkLoads = true
                }
                view!!.webViewClient = object : WebViewClient() {
                    override fun shouldInterceptRequest(view: WebView?, request: WebResourceRequest?): WebResourceResponse {
                        if (request?.url?.scheme in setOf("http", "https")) intercepted.incrementAndGet()
                        return WebResourceResponse("text/plain", "UTF-8", ByteArrayInputStream(ByteArray(0)))
                    }
                    override fun onPageFinished(view: WebView, url: String?) { pageLoaded.countDown() }
                }
                view!!.loadDataWithBaseURL(null, html, "text/html", "UTF-8", null)
            }
            assertTrue("page load", pageLoaded.await(30, TimeUnit.SECONDS))
            val done = CountDownLatch(1)
            var result: String? = null
            instrumentation.runOnMainSync {
                view!!.evaluateJavascript("""(function(){const scripts=['bengali','myanmar','thai','devanagari','tamil'];const samples=['বাংলা','မြန်မာ','ไทย','हिन्दी','தமிழ்'];Promise.all(scripts.flatMap((s,i)=>[400,600].map(w=>document.fonts.load(w+' 20px WorkPass-'+s,samples[i])))).then(r=>document.body.dataset.fonts=r.map(x=>x.length).join(','));return true})()""") { }
            }
            for (attempt in 0 until 100) {
                val read = CountDownLatch(1)
                instrumentation.runOnMainSync {
                    view!!.evaluateJavascript("document.body.dataset.fonts || ''") { result = it; read.countDown() }
                }
                assertTrue(read.await(5, TimeUnit.SECONDS))
                if (result != "\"\"") { done.countDown(); break }
                Thread.sleep(100)
            }
            assertTrue("font loading completed", done.await(1, TimeUnit.SECONDS))
            assertEquals("\"1,1,1,1,1,1,1,1,1,1\"", result)
            assertEquals("no external resource request", 0, intercepted.get())
        } finally {
            instrumentation.runOnMainSync { view?.destroy() }
        }
    }
}
