package com.workpasshub.android.ui.payroll

import android.content.Context
import android.content.ContextWrapper
import android.app.Activity
import android.print.PrintManager
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import com.workpasshub.android.R
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import java.io.ByteArrayInputStream
import java.util.concurrent.atomic.AtomicBoolean

private fun Context.printActivity(): Activity? {
    var current: Context = this
    while (current is ContextWrapper) {
        if (current is Activity) return current
        val next = current.baseContext
        if (next === current) break
        current = next
    }
    return current as? Activity
}

/** An in-memory document, fetched afresh under the current employee session. */
@Composable internal fun PayrollPrintAction(s: PayrollSettlementState, c: PayrollSettlementController) {
    val d = s.detail ?: return
    if (s.scope != "mine" || d.status != "approved" || d.publicationStatus != "published" || d.windowPeriod?.kind != "regular_window") return
    if (!d.canPrintEmployeePayslip) {
        Text(stringResource(R.string.payroll_print_unsupported), modifier = Modifier.testTag("payroll-print-unsupported"))
        return
    }
    Text(stringResource(R.string.payroll_print_historical), style = MaterialTheme.typography.bodySmall)
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var loading by remember(s.identity, d.id, d.publicationVersion) { mutableStateOf(false) }
    var error by remember(s.identity, d.id, d.publicationVersion) { mutableStateOf<Int?>(null) }
    val alive = remember(s.identity, d.id, d.publicationVersion) { AtomicBoolean(true) }
    var renderer by remember(s.identity, d.id, d.publicationVersion) { mutableStateOf<WebView?>(null) }
    DisposableEffect(alive) { onDispose { alive.set(false); renderer?.stopLoading(); renderer?.destroy(); renderer = null } }
    Button(onClick = {
        val lease = c.printLease() ?: return@Button
        loading = true; error = null
        scope.launch {
            var waitingForPage = false
            try {
                val html = c.prepareEmployeePrint(lease)
                val offlineHtml = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
                    PayslipOfflineFonts.apply(context.applicationContext, html)
                }
                val handled = AtomicBoolean(false)
                var created: WebView? = null
                kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.Main.immediate) {
                    if (!alive.get() || !c.isPrintCurrent(lease)) return@withContext
                    renderer?.destroy()
                    val activity = context.printActivity()
                    if (activity == null) { error = R.string.payroll_print_device_unavailable; return@withContext }
                    val view = WebView(activity); created = view; renderer = view
                    view.settings.apply {
                        javaScriptEnabled = false; domStorageEnabled = false; allowFileAccess = false; allowContentAccess = false
                        blockNetworkLoads = true; cacheMode = android.webkit.WebSettings.LOAD_NO_CACHE
                    }
                    view.webViewClient = object : WebViewClient() {
                        override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?) = true
                        override fun shouldInterceptRequest(view: WebView?, request: WebResourceRequest?): WebResourceResponse =
                            WebResourceResponse("text/plain", "UTF-8", ByteArrayInputStream(ByteArray(0)))
                        override fun onPageFinished(v: WebView, url: String?) {
                            if (!handled.compareAndSet(false, true)) return
                            if (alive.get()) loading = false
                            if (!alive.get() || !c.isPrintCurrent(lease)) return
                            try {
                                val manager = (activity as? com.workpasshub.android.MainActivity)?.activityPrintService()
                                if (manager == null) error = R.string.payroll_print_device_unavailable
                                else manager.print(context.getString(R.string.payroll_print_job), v.createPrintDocumentAdapter(context.getString(R.string.payroll_print_job)), null)
                            } catch (_: Exception) { error = R.string.payroll_print_device_unavailable }
                        }
                    }
                    waitingForPage = true
                    view.loadDataWithBaseURL(null, offlineHtml, "text/html", "UTF-8", null)
                }
                if (waitingForPage) {
                    kotlinx.coroutines.delay(15_000)
                    kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.Main.immediate) {
                        if (handled.compareAndSet(false, true) && alive.get()) { created?.stopLoading(); loading = false; error = R.string.payroll_print_failed }
                    }
                }
            } catch (e: CancellationException) { throw e }
            catch (_: Exception) { if (alive.get()) error = R.string.payroll_print_failed }
            finally { if (alive.get() && !waitingForPage) loading = false }
        }
    }, enabled = !loading && !s.loading, modifier = Modifier.testTag("payroll-print")) { Text(stringResource(R.string.payroll_print_action)) }
    error?.let { Text(stringResource(it), color = MaterialTheme.colorScheme.error, modifier = Modifier.testTag("payroll-print-error")) }
}
