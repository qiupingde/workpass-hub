package com.workpasshub.android.data

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import okhttp3.Cookie
import okhttp3.CookieJar
import okhttp3.HttpUrl
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

interface PrivatePreferences {
    fun get(name: String): String?
    /** A corrupted durable command must not be mistaken for an absent one. */
    fun getStrict(name: String): String? = get(name)
    fun putDurable(name: String, value: String?)
}

/** Session cookies never enter logs, backup or a plain-text preferences file. */
class SessionStore(context: Context, preferencesName: String = "workpass_secure") : PrivatePreferences {
    private val preferences = context.getSharedPreferences(preferencesName, Context.MODE_PRIVATE)
    private val alias = "workpass.session.v1"
    private val cookieEpochs = mutableMapOf<String, Long>()
    @Synchronized internal fun cookieEpoch(storageKey: String): Long = cookieEpochs[storageKey] ?: 0L
    @Synchronized internal fun writeCookies(storageKey: String, epoch: Long, value: String) {
        if (cookieEpoch(storageKey) == epoch) put(storageKey, value)
    }
    @Synchronized internal fun retireCookies(storageKey: String, epoch: Long) {
        if (cookieEpoch(storageKey) != epoch) return
        cookieEpochs[storageKey] = epoch + 1
        putDurable(storageKey, null)
    }
    private fun key(): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getKey(alias, null) as? SecretKey)?.let { return it }
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").apply {
            init(KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build())
        }.generateKey()
    }
    @Synchronized override fun get(name: String): String? {
        return runCatching { getStrict(name) }.getOrElse { preferences.edit().remove(name).apply(); null }
    }
    @Synchronized override fun getStrict(name: String): String? {
        val value = preferences.getString(name, null) ?: return null
        val bytes = Base64.decode(value, Base64.NO_WRAP)
        require(bytes.size > 12)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, bytes.copyOfRange(0, 12)))
        cipher.updateAAD(name.toByteArray(Charsets.UTF_8))
        return String(cipher.doFinal(bytes.copyOfRange(12, bytes.size)), Charsets.UTF_8)
    }
    @Synchronized fun put(name: String, value: String?) {
        if (value == null) { preferences.edit().remove(name).apply(); return }
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, key())
        cipher.updateAAD(name.toByteArray(Charsets.UTF_8))
        preferences.edit().putString(name, Base64.encodeToString(cipher.iv + cipher.doFinal(value.toByteArray(Charsets.UTF_8)), Base64.NO_WRAP)).apply()
    }
    @Synchronized override fun putDurable(name: String, value: String?) {
        val edit = preferences.edit()
        if (value == null) edit.remove(name)
        else {
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.ENCRYPT_MODE, key()); cipher.updateAAD(name.toByteArray(Charsets.UTF_8))
            edit.putString(name, Base64.encodeToString(cipher.iv + cipher.doFinal(value.toByteArray(Charsets.UTF_8)), Base64.NO_WRAP))
        }
        check(edit.commit()) { "attendance_storage_failed" }
    }
}

class PersistentCookieJar(private val store: SessionStore, private val server: HttpUrl) : CookieJar {
    private val storageKey = "cookies:" + server.toString()
    private val epoch = store.cookieEpoch(storageKey)
    fun isCurrent(): Boolean = store.cookieEpoch(storageKey) == epoch
    private val cookies = runCatching {
        Json.decodeFromString<List<String>>(store.get(storageKey) ?: "[]").mapNotNull { Cookie.parse(server, it) }.toMutableList()
    }.getOrElse { mutableListOf() }
    @Synchronized override fun saveFromResponse(url: HttpUrl, cookies: List<Cookie>) {
        if (!isCurrent() || url.host != server.host || url.port != server.port || url.scheme != server.scheme) return
        cookies.forEach { incoming ->
            this.cookies.removeAll { it.name == incoming.name && it.domain == incoming.domain && it.path == incoming.path }
            if (incoming.expiresAt > System.currentTimeMillis()) this.cookies.add(incoming)
        }
        persist()
    }
    @Synchronized override fun loadForRequest(url: HttpUrl): List<Cookie> {
        if (!isCurrent() || url.host != server.host || url.port != server.port || url.scheme != server.scheme) return emptyList()
        cookies.removeAll { it.expiresAt <= System.currentTimeMillis() }
        return cookies.filter { it.matches(url) }
    }
    @Synchronized fun clear() { cookies.clear(); store.retireCookies(storageKey, epoch) }
    private fun persist() = store.writeCookies(storageKey, epoch, Json.encodeToString(cookies.map { it.toString() }))
}
