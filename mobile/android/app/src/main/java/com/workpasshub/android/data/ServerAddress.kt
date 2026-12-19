package com.workpasshub.android.data

import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull

object ServerAddress {
    /** Enterprise service roots only. HTTP is limited to private IPs in debug builds. */
    fun parse(input: String, debug: Boolean): HttpUrl {
        val url = input.trim().toHttpUrlOrNull() ?: throw IllegalArgumentException("invalid_server")
        require(url.username.isEmpty() && url.password.isEmpty() && url.query == null && url.fragment == null) { "invalid_server" }
        require(url.encodedPath == "/") { "server_root_required" }
        require(url.isHttps || (debug && privateHost(url.host))) { "https_required" }
        return url
    }

    private fun privateHost(host: String): Boolean {
        if (host == "localhost" || host == "::1") return true
        val parts = host.split('.').map { it.toIntOrNull() ?: return false }
        if (parts.size != 4 || parts.any { it !in 0..255 }) return false
        return parts[0] == 127 || parts[0] == 10 ||
            (parts[0] == 192 && parts[1] == 168) ||
            (parts[0] == 172 && parts[1] in 16..31)
    }
}
