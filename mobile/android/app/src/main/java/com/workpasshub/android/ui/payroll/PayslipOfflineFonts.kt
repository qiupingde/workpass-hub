package com.workpasshub.android.ui.payroll

import android.content.Context
import android.util.Base64

/** Local font data keeps payslip printing offline, including when system fonts are absent. */
internal object PayslipOfflineFonts {
    private val scripts = listOf("bengali", "myanmar", "thai", "devanagari", "tamil")
    private val weights = listOf(400, 600)

    fun apply(context: Context, html: String): String {
        val endOfHead = html.indexOf("</head>", ignoreCase = true)
        require(endOfHead >= 0) { "Invalid payslip document" }
        val css = buildString {
            append("<style>")
            for (script in scripts) for (weight in weights) {
                val tamil = script == "tamil"
                val name = if (tamil) "Lohit-Tamil.ttf" else "noto-sans-$script-$script-$weight-normal.woff2"
                val bytes = context.assets.open("payslip-fonts/$name").use { it.readBytes() }
                val encoded = Base64.encodeToString(bytes, Base64.NO_WRAP)
                append("@font-face{font-family:'WorkPass-$script';font-style:normal;font-weight:$weight;")
                if (tamil) append("unicode-range:U+0B80-0BFF,U+200C-200D;")
                val format = if (tamil) "ttf" else "woff2"
                val cssFormat = if (tamil) "truetype" else "woff2"
                append("src:url(data:font/$format;base64,$encoded) format('$cssFormat');}")
            }
            append("body{font-family:")
            append(scripts.joinToString(",") { "'WorkPass-$it'" })
            append(",system-ui,sans-serif}</style>")
        }
        return html.substring(0, endOfHead) + css + html.substring(endOfHead)
    }
}
