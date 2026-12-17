package app.nexus.player

import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.Mac
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/**
 * Crypto for "Configurar através do telemóvel" (docs/qr-onboarding.md), identical to
 * apps/mobile/src/pairing/crypto.ts (@noble/ciphers + @noble/hashes on the phone page):
 *
 * - key  = HKDF-SHA256(secret, salt = sessionId, info = "nexus-pair-v1", 32)   (RFC 5869, via HmacSHA256)
 * - code = HKDF-SHA256(secret, salt = sessionId, info = "nexus-pair-confirm", 4) → uint32 mod 10000
 * - AES-256-GCM (128-bit tag), 12-byte nonce, associated data "<sessionId>|<counter>"
 *
 * Pure JVM (no Android classes) so it is unit-tested with RFC test vectors and a vector produced by the
 * JavaScript implementation. Never logs keys, secrets or plaintext.
 */
object PairingCrypto {
    const val PAIR_INFO = "nexus-pair-v1"
    const val CONFIRM_INFO = "nexus-pair-confirm"
    const val SECRET_BYTES = 32
    const val NONCE_BYTES = 12
    private val random = SecureRandom()

    fun randomBytes(n: Int): ByteArray = ByteArray(n).also { random.nextBytes(it) }

    private fun hmac(key: ByteArray, data: ByteArray): ByteArray {
        val mac = Mac.getInstance("HmacSHA256")
        // RFC 5869: an empty salt means a string of HashLen zeros (SecretKeySpec rejects empty keys).
        mac.init(SecretKeySpec(if (key.isEmpty()) ByteArray(32) else key, "HmacSHA256"))
        return mac.doFinal(data)
    }

    /** HKDF-SHA256 (RFC 5869): extract then expand. */
    fun hkdf(ikm: ByteArray, salt: ByteArray, info: ByteArray, length: Int): ByteArray {
        require(length in 1..255 * 32) { "invalid length" }
        val prk = hmac(salt, ikm)
        val out = ByteArray(length)
        var t = ByteArray(0)
        var pos = 0
        var i = 1
        while (pos < length) {
            t = hmac(prk, t + info + byteArrayOf(i.toByte()))
            val n = minOf(t.size, length - pos)
            System.arraycopy(t, 0, out, pos, n)
            pos += n
            i++
        }
        return out
    }

    fun deriveKey(secret: ByteArray, sessionId: String): ByteArray {
        require(secret.size == SECRET_BYTES) { "invalid secret" }
        return hkdf(secret, sessionId.toByteArray(Charsets.UTF_8), PAIR_INFO.toByteArray(Charsets.UTF_8), 32)
    }

    fun confirmCode(secret: ByteArray, sessionId: String): String {
        val b = hkdf(secret, sessionId.toByteArray(Charsets.UTF_8), CONFIRM_INFO.toByteArray(Charsets.UTF_8), 4)
        val n = ((b[0].toLong() and 0xff) shl 24) or ((b[1].toLong() and 0xff) shl 16) or ((b[2].toLong() and 0xff) shl 8) or (b[3].toLong() and 0xff)
        return (n % 10000).toString().padStart(4, '0')
    }

    fun aad(sessionId: String, counter: Long): ByteArray = "$sessionId|$counter".toByteArray(Charsets.UTF_8)

    /** Throws (javax.crypto.AEADBadTagException) when the ciphertext, nonce, counter or session do not match. */
    fun open(key: ByteArray, sessionId: String, counter: Long, nonce: ByteArray, ciphertext: ByteArray): ByteArray {
        require(nonce.size == NONCE_BYTES) { "invalid nonce" }
        val c = Cipher.getInstance("AES/GCM/NoPadding")
        c.init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, nonce))
        c.updateAAD(aad(sessionId, counter))
        return c.doFinal(ciphertext)
    }

    /** Used by tests and the future phone-remote replies (TV → phone). */
    fun seal(key: ByteArray, sessionId: String, counter: Long, nonce: ByteArray, plaintext: ByteArray): ByteArray {
        require(nonce.size == NONCE_BYTES) { "invalid nonce" }
        val c = Cipher.getInstance("AES/GCM/NoPadding")
        c.init(Cipher.ENCRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, nonce))
        c.updateAAD(aad(sessionId, counter))
        return c.doFinal(plaintext)
    }

    private const val ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"

    /** base64url without padding (java.util.Base64 needs API 26; minSdk is 24). */
    fun b64url(bytes: ByteArray): String {
        val sb = StringBuilder((bytes.size * 4 + 2) / 3)
        var i = 0
        while (i < bytes.size) {
            val b0 = bytes[i].toInt() and 0xff
            val b1 = if (i + 1 < bytes.size) bytes[i + 1].toInt() and 0xff else 0
            val b2 = if (i + 2 < bytes.size) bytes[i + 2].toInt() and 0xff else 0
            sb.append(ALPHABET[b0 shr 2]).append(ALPHABET[((b0 and 3) shl 4) or (b1 shr 4)])
            if (i + 1 < bytes.size) sb.append(ALPHABET[((b1 and 15) shl 2) or (b2 shr 6)])
            if (i + 2 < bytes.size) sb.append(ALPHABET[b2 and 63])
            i += 3
        }
        return sb.toString()
    }

    /** Strict base64url decoding; throws IllegalArgumentException on anything else. */
    fun b64urlDecode(text: String): ByteArray {
        require(text.length % 4 != 1) { "invalid base64url" }
        val out = java.io.ByteArrayOutputStream(text.length * 3 / 4)
        var buf = 0
        var bits = 0
        for (ch in text) {
            val v = ALPHABET.indexOf(ch)
            require(v >= 0) { "invalid base64url" }
            buf = (buf shl 6) or v
            bits += 6
            if (bits >= 8) { bits -= 8; out.write((buf shr bits) and 0xff) }
        }
        return out.toByteArray()
    }
}
