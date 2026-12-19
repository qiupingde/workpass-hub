package com.workpasshub.android.data.attendance

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

interface OutboxCipher {
    fun encrypt(aad: String, plaintext: ByteArray): ByteArray
    fun decrypt(aad: String, encrypted: ByteArray): ByteArray
}

/** Only encrypted payload bytes are written to the database, bound to an immutable scope and ID. */
class AttendanceCrypto(private val alias: String = "workpass.attendance.v1") : OutboxCipher {
    @Synchronized private fun key(): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getKey(alias, null) as? SecretKey)?.let { return it }
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").apply {
            init(KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build())
        }.generateKey()
    }
    override fun encrypt(aad: String, plaintext: ByteArray): ByteArray {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, key()); cipher.updateAAD(aad.toByteArray())
        return cipher.iv + cipher.doFinal(plaintext)
    }
    override fun decrypt(aad: String, encrypted: ByteArray): ByteArray {
        require(encrypted.size >= 28) { "attendance_queue_unreadable" }
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, encrypted.copyOfRange(0, 12)))
        cipher.updateAAD(aad.toByteArray())
        return cipher.doFinal(encrypted.copyOfRange(12, encrypted.size))
    }
}
