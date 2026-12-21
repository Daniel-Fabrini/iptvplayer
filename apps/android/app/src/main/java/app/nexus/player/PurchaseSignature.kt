package app.nexus.player

import java.security.KeyFactory
import java.security.PublicKey
import java.security.Signature
import java.security.spec.X509EncodedKeySpec

/**
 * Checks Play's purchase signature (Purchase.signature over Purchase.originalJson, SHA1withRSA) with the app's
 * Play licence public key (Play Console → Monetization setup → Licensing; Gradle property `nexusPlayLicenseKey`,
 * a public key, not a secret). With no key built in, verification is off and every purchase passes this check.
 * With a key, anything that does not verify (bad key, empty or forged signature) is rejected.
 * [decode] is a Base64 decoder (android.util.Base64 on the device, java.util.Base64 in JVM tests).
 */
class PurchaseSignature(private val keyBase64: String, private val decode: (String) -> ByteArray) {
    val enabled: Boolean get() = keyBase64.isNotBlank()

    private val key: PublicKey? by lazy {
        runCatching { KeyFactory.getInstance("RSA").generatePublic(X509EncodedKeySpec(decode(keyBase64.trim()))) }.getOrNull()
    }

    fun verify(signedData: String, signatureBase64: String): Boolean {
        if (!enabled) return true
        val k = key ?: return false
        if (signedData.isEmpty() || signatureBase64.isBlank()) return false
        return runCatching {
            Signature.getInstance("SHA1withRSA").run {
                initVerify(k)
                update(signedData.toByteArray(Charsets.UTF_8))
                verify(decode(signatureBase64))
            }
        }.getOrDefault(false)
    }
}
