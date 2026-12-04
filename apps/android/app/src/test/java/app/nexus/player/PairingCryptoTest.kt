package app.nexus.player

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.json.JSONObject
import org.junit.Test

class PairingCryptoTest {
    private fun hex(s: String) = ByteArray(s.length / 2) { s.substring(it * 2, it * 2 + 2).toInt(16).toByte() }

    // RFC 5869 Appendix A.1
    @Test fun hkdfRfc5869Case1() {
        val okm = PairingCrypto.hkdf(hex("0b".repeat(22)), hex("000102030405060708090a0b0c"), hex("f0f1f2f3f4f5f6f7f8f9"), 42)
        assertArrayEquals(hex("3cb25f25faacd57a90434f64d0362f2a2d2d0a90cf1a5a4c5db02d56ecc4c5bf34007208d5b887185865"), okm)
    }

    // RFC 5869 Appendix A.2 (longer inputs, several expand blocks)
    @Test fun hkdfRfc5869Case2() {
        val ikm = ByteArray(80) { it.toByte() }
        val salt = ByteArray(80) { (0x60 + it).toByte() }
        val info = ByteArray(80) { (0xb0 + it).toByte() }
        val okm = PairingCrypto.hkdf(ikm, salt, info, 82)
        assertArrayEquals(hex("b11e398dc80327a1c8e7f78c596a49344f012eda2d4efad8a050cc4c19afa97c59045a99cac7827271cb41c65e590e09da3275600c2f09b8367793a9aca3db71cc30c58179ec3e87c14c01d5c1f3434f1d87"), okm)
    }

    // RFC 5869 Appendix A.3 (empty salt and info)
    @Test fun hkdfRfc5869Case3() {
        val okm = PairingCrypto.hkdf(hex("0b".repeat(22)), ByteArray(0), ByteArray(0), 42)
        assertArrayEquals(hex("8da4e775a563c18f715f802a063c5a31b8a11f5c5ee1879ec3454e5f3c738d2d9d201395faa4b61a96c8"), okm)
    }

    @Test fun base64urlRoundTripAndStrictness() {
        for (n in 0..40) {
            val b = ByteArray(n) { (it * 37 + 5).toByte() }
            assertArrayEquals(b, PairingCrypto.b64urlDecode(PairingCrypto.b64url(b)))
        }
        assertEquals("oKGio6Slpqeoqaqr", PairingCrypto.b64url(ByteArray(12) { (0xa0 + it).toByte() }))
        assertThrows(IllegalArgumentException::class.java) { PairingCrypto.b64urlDecode("ab+c") }
        assertThrows(IllegalArgumentException::class.java) { PairingCrypto.b64urlDecode("abcde") }
    }

    /** Vector produced by apps/mobile/src/pairing/crypto.ts (@noble), also asserted in pairing.test.ts. */
    @Test fun decryptsVectorFromJavaScript() {
        val secret = ByteArray(32) { it.toByte() }
        val sid = "AAAAAAAAAAAAAAAAAAAAAA"
        val key = PairingCrypto.deriveKey(secret, sid)
        assertEquals(JS_KEY, PairingCrypto.b64url(key))
        assertEquals(JS_CODE, PairingCrypto.confirmCode(secret, sid))
        val plain = PairingCrypto.open(key, sid, 7, PairingCrypto.b64urlDecode(JS_NONCE), PairingCrypto.b64urlDecode(JS_CT))
        val o = JSONObject(String(plain, Charsets.UTF_8))
        assertEquals("config", o.getString("t"))
        assertEquals("http://example.com/list.m3u", o.getJSONObject("p").getString("url"))
        // Wrong counter (associated data), wrong session, flipped bit: all rejected by the GCM tag.
        assertThrows(Exception::class.java) { PairingCrypto.open(key, sid, 8, PairingCrypto.b64urlDecode(JS_NONCE), PairingCrypto.b64urlDecode(JS_CT)) }
        assertThrows(Exception::class.java) { PairingCrypto.open(key, "BAAAAAAAAAAAAAAAAAAAAA", 7, PairingCrypto.b64urlDecode(JS_NONCE), PairingCrypto.b64urlDecode(JS_CT)) }
        val bad = PairingCrypto.b64urlDecode(JS_CT).also { it[3] = (it[3].toInt() xor 1).toByte() }
        assertThrows(Exception::class.java) { PairingCrypto.open(key, sid, 7, PairingCrypto.b64urlDecode(JS_NONCE), bad) }
    }

    @Test fun sealOpenRoundTrip() {
        val key = PairingCrypto.randomBytes(32)
        val nonce = PairingCrypto.randomBytes(12)
        val ct = PairingCrypto.seal(key, "s", 1, nonce, "olá".toByteArray())
        assertEquals("olá", String(PairingCrypto.open(key, "s", 1, nonce, ct)))
    }

    companion object {
        const val JS_KEY = "QbPbtiFMZVhLTXJW4J088XSNfe7blA5e5UnjOUTQ62g"
        const val JS_CODE = "9898"
        const val JS_NONCE = "oKGio6Slpqeoqaqr"
        const val JS_CT = "1bg-M93S8lF7pUHpCzHCn6wr13LgVAri5wI2h4vVzE12w4fRcbrL5wRM0k4ppaZH1fV4buKGiO9Jz0kzeEIvaZ4SQKxdvqRSH7ixUi8jFisD85eMGSg3qWHP0Ayb_9ZBXGb2k1kmG7A"
    }
}
