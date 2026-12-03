package app.nexus.player

import android.annotation.SuppressLint
import android.content.Context
import android.content.SharedPreferences
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Small encrypted key/value store for settings that must not sit in plain WebView storage
 * (parental PIN hash, locked channels). Values are encrypted with AES-256-GCM under a key that is
 * generated inside and never leaves the Android Keystore; the key alias is bound into each value as
 * associated data so ciphertexts cannot be swapped between keys.
 *
 * Direct Keystore use replaces androidx.security:security-crypto, whose EncryptedSharedPreferences
 * API is deprecated (1.1.0) and was never wired into this app.
 */
@SuppressLint("UseKtx") // explicit commit(): callers need to know the value reached disk
class SecureStore(context: Context) {
    private val prefs: SharedPreferences = context.getSharedPreferences(FILE, Context.MODE_PRIVATE)

    /** Null when the key was never written. Throws when a stored value can no longer be decrypted. */
    @Synchronized
    fun get(key: String): String? = read(checkKey(key))

    /** True only once the value is on disk (commit) and reads back identically. */
    @Synchronized
    fun set(key: String, value: String): Boolean = isAllowedKey(key) && write(key, value)

    @Synchronized
    fun remove(key: String): Boolean = prefs.edit().remove(checkKey(key)).commit()

    /**
     * The football-data.org token. Stored under [SPORTS_TOKEN_KEY], which [isAllowedKey] rejects, so the
     * page can set, test and clear it but never read it back (secureGet); only native code sends it.
     */
    @Synchronized
    fun sportsToken(): String? = runCatching { read(SPORTS_TOKEN_KEY) }.getOrNull()

    @Synchronized
    fun setSportsToken(value: String): Boolean = write(SPORTS_TOKEN_KEY, value)

    @Synchronized
    fun hasSportsToken(): Boolean = prefs.contains(SPORTS_TOKEN_KEY)

    @Synchronized
    fun clearSportsToken(): Boolean = prefs.edit().remove(SPORTS_TOKEN_KEY).commit()

    private fun read(key: String): String? {
        val stored = prefs.getString(key, null) ?: return null
        val bytes = Base64.decode(stored, Base64.NO_WRAP)
        require(bytes.size > IV_BYTES) { "Corrupted secure value" }
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.DECRYPT_MODE, secretKey(), GCMParameterSpec(TAG_BITS, bytes, 0, IV_BYTES))
        cipher.updateAAD(key.toByteArray())
        return String(cipher.doFinal(bytes, IV_BYTES, bytes.size - IV_BYTES), Charsets.UTF_8)
    }

    private fun write(key: String, value: String): Boolean = runCatching {
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.ENCRYPT_MODE, secretKey())
        cipher.updateAAD(key.toByteArray())
        val sealed = cipher.iv + cipher.doFinal(value.toByteArray(Charsets.UTF_8))
        prefs.edit().putString(key, Base64.encodeToString(sealed, Base64.NO_WRAP)).commit() && read(key) == value // synchronous commit: the caller is told the truth
    }.getOrDefault(false)

    private fun secretKey(): SecretKey {
        val ks = KeyStore.getInstance(KEYSTORE).apply { load(null) }
        (ks.getKey(ALIAS, null) as? SecretKey)?.let { return it }
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE).run {
            init(
                KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                    .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                    .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                    .setKeySize(256)
                    .build(),
            )
            generateKey()
        }
    }

    companion object {
        private const val FILE = "nexus_secure"
        private const val KEYSTORE = "AndroidKeyStore"
        private const val ALIAS = "nexus.secure.v1"
        private const val TRANSFORMATION = "AES/GCM/NoPadding"
        private const val IV_BYTES = 12
        private const val TAG_BITS = 128
        /** Internal key outside the "nexus." namespace: unreachable through the bridge's secureGet/Set/Remove. */
        const val SPORTS_TOKEN_KEY = "internal.sports.token"

        /** Only the app's own namespaced settings may be stored (keeps the bridge from becoming a general store). */
        fun isAllowedKey(key: String): Boolean = key.length in 7..80 && key.startsWith("nexus.") && key.all { it.isLetterOrDigit() || it in ".-_" }
        private fun checkKey(key: String): String { require(isAllowedKey(key)) { "Key not allowed" }; return key }
    }
}
