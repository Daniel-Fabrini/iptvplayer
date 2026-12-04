package app.nexus.player

import org.json.JSONObject

/** Phone-side sealing for tests (what pair.html does with @noble). */
class TestPhone(private val secret: ByteArray, private val sessionId: String) {
    private val key = PairingCrypto.deriveKey(secret, sessionId)
    var counter = 1L

    fun seal(message: JSONObject, c: Long = counter++, nonce: ByteArray = PairingCrypto.randomBytes(12)): String {
        val ct = PairingCrypto.seal(key, sessionId, c, nonce, message.toString().toByteArray(Charsets.UTF_8))
        return JSONObject().put("v", 1).put("c", c).put("n", PairingCrypto.b64url(nonce)).put("ct", PairingCrypto.b64url(ct)).toString()
    }

    fun hello() = seal(JSONObject().put("t", "hello"))
    fun config(p: JSONObject) = seal(JSONObject().put("t", "config").put("p", p))

    companion object {
        fun m3u() = JSONObject().put("type", "m3u-url").put("name", "Sala").put("url", "http://example.com/list.m3u")
        fun xtream() = JSONObject().put("type", "xtream").put("name", "X").put("server", "provider.example:8080").put("username", "u").put("password", "p@ss")
    }
}

/** Key order independent comparison (android.jar's org.json has no toMap()). */
fun jsonMap(text: String): Map<String, Any?> {
    val o = JSONObject(text)
    return o.keys().asSequence().associateWith { o.get(it) }
}
