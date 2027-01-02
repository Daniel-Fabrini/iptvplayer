package app.nexus.player

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.Signature
import java.security.interfaces.RSAPublicKey
import java.security.spec.X509EncodedKeySpec
import java.util.Base64
import java.util.Properties

class PurchaseSignatureTest {
    private val pair = KeyPairGenerator.getInstance("RSA").apply { initialize(2048) }.generateKeyPair()
    private val keyB64 = Base64.getEncoder().encodeToString(pair.public.encoded)
    private val decode: (String) -> ByteArray = { Base64.getMimeDecoder().decode(it) }
    private val json = "{\"orderId\":\"GPA.1\",\"packageName\":\"app.nexus.player\",\"productId\":\"nexus_lifetime\",\"purchaseState\":0}"

    private fun sign(data: String): String = Signature.getInstance("SHA1withRSA").run {
        initSign(pair.private); update(data.toByteArray(Charsets.UTF_8)); Base64.getEncoder().encodeToString(sign())
    }

    @Test fun validSignaturePasses() {
        assertTrue(PurchaseSignature(keyB64, decode).verify(json, sign(json)))
    }

    @Test fun tamperedJsonForgedOrMissingSignatureFails() {
        val v = PurchaseSignature(keyB64, decode)
        val sig = sign(json)
        assertFalse(v.verify(json.replace("nexus_lifetime", "nexus_lifetime "), sig))
        assertFalse(v.verify(json, ""))
        assertFalse(v.verify(json, "AAAA"))
        assertFalse(v.verify("", sig))
        val other = KeyPairGenerator.getInstance("RSA").apply { initialize(2048) }.generateKeyPair()
        assertFalse(PurchaseSignature(Base64.getEncoder().encodeToString(other.public.encoded), decode).verify(json, sig))
    }

    @Test fun badKeyFailsClosedAndNoKeyDisablesVerification() {
        assertFalse(PurchaseSignature("not-a-key", decode).verify(json, sign(json)))
        assertTrue(PurchaseSignature("", decode).verify(json, ""))
        assertFalse(PurchaseSignature("", decode).enabled)
    }

    /** The key committed in gradle.properties (and built into BuildConfig) is a valid 2048-bit RSA X.509 public key. */
    @Test fun committedPlayLicenseKeyIsAValidRsaPublicKey() {
        val props = Properties().apply { File("../gradle.properties").inputStream().use { load(it) } }
        val key = props.getProperty("nexusPlayLicenseKey").orEmpty().trim()
        assertTrue("nexusPlayLicenseKey is empty", key.isNotEmpty())
        assertEquals(key, BuildConfig.NEXUS_PLAY_LICENSE_KEY)
        val pub = KeyFactory.getInstance("RSA").generatePublic(X509EncodedKeySpec(Base64.getDecoder().decode(key))) as RSAPublicKey
        assertEquals(2048, pub.modulus.bitLength())
        assertTrue(PurchaseSignature(key, decode).enabled)
    }
}
