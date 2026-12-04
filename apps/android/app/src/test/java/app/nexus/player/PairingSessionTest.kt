package app.nexus.player

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.json.JSONObject

class PairingSessionTest {
    private var now = 1_000L
    private val secret = ByteArray(32) { (it * 3).toByte() }
    private val sid = "abcdefghijklmnopqrstuv"
    private fun session() = PairingSession(sid, secret, now + PairingSession.TTL_MS) { now }

    @Test fun helloThenSubmitThenSuccessClosesForGood() {
        val s = session(); val phone = TestPhone(secret, sid)
        assertEquals(PairingSession.State.WAITING, s.state)
        assertTrue(s.hello(phone.hello()) is PairingSession.Outcome.Accepted)
        assertEquals(PairingSession.State.CONNECTED, s.state)
        val r = s.submit(phone.config(TestPhone.xtream()))
        assertTrue(r is PairingSession.Outcome.Accepted)
        assertEquals("p@ss", (r as PairingSession.Outcome.Accepted).payload!!.getString("password"))
        assertEquals(PairingSession.Outcome.Busy, s.submit(phone.config(TestPhone.m3u())))
        assertTrue(s.report(true, "ok"))
        assertEquals(JSONObject("""{"state":"done","result":"ok"}""").toMap(), JSONObject(s.statusJson()).toMap())
        assertEquals(PairingSession.Outcome.Gone, s.submit(phone.config(TestPhone.m3u())))
        assertEquals(PairingSession.Outcome.Gone, s.hello(phone.hello()))
    }

    @Test fun failedImportLetsThePhoneSendAgain() {
        val s = session(); val phone = TestPhone(secret, sid)
        s.hello(phone.hello()); s.submit(phone.config(TestPhone.xtream()))
        s.report(false, "auth")
        assertEquals(JSONObject("""{"state":"failed","result":"auth"}""").toMap(), JSONObject(s.statusJson()).toMap())
        assertTrue(s.submit(phone.config(TestPhone.xtream())) is PairingSession.Outcome.Accepted)
        assertFalse(s.statusJson().contains("result"))
    }

    @Test fun submitBeforeHelloIsRejected() {
        val s = session(); val phone = TestPhone(secret, sid)
        assertEquals(PairingSession.Outcome.Rejected, s.submit(phone.config(TestPhone.m3u())))
    }

    @Test fun expires() {
        val s = session(); val phone = TestPhone(secret, sid)
        now += PairingSession.TTL_MS
        assertEquals(PairingSession.Outcome.Gone, s.hello(phone.hello()))
        assertEquals(PairingSession.State.EXPIRED, s.state)
        assertEquals(JSONObject("""{"state":"expired"}""").toMap(), JSONObject(s.statusJson()).toMap())
    }

    @Test fun replayedBodiesAreRejected() {
        val s = session(); val phone = TestPhone(secret, sid)
        val hello = phone.hello()
        assertTrue(s.hello(hello) is PairingSession.Outcome.Accepted)
        assertEquals(PairingSession.Outcome.Rejected, s.hello(hello)) // same counter + nonce
        val nonce = PairingCrypto.randomBytes(12)
        assertTrue(s.hello(phone.seal(JSONObject().put("t", "hello"), 10, nonce)) is PairingSession.Outcome.Accepted)
        assertEquals(PairingSession.Outcome.Rejected, s.hello(phone.seal(JSONObject().put("t", "hello"), 11, nonce))) // nonce reuse
        assertEquals(PairingSession.Outcome.Rejected, s.hello(phone.seal(JSONObject().put("t", "hello"), 5))) // older counter
    }

    @Test fun fiveFailuresBurnTheSession() {
        val s = session(); val phone = TestPhone(secret, sid)
        val wrong = TestPhone(ByteArray(32), sid)
        repeat(4) { assertEquals(PairingSession.Outcome.Rejected, s.hello(wrong.hello())) }
        assertEquals(PairingSession.Outcome.Burned, s.hello("{not json"))
        assertEquals(PairingSession.State.BURNED, s.state)
        assertEquals(PairingSession.Outcome.Gone, s.hello(phone.hello()))
        assertEquals(JSONObject("""{"state":"closed"}""").toMap(), JSONObject(s.statusJson()).toMap())
    }

    @Test fun wrongMessageTypeAndInvalidPayloadsAreRejected() {
        val s = session(); val phone = TestPhone(secret, sid)
        assertEquals(PairingSession.Outcome.Rejected, s.hello(phone.seal(JSONObject().put("t", "config"))))
        s.hello(phone.hello())
        assertEquals(PairingSession.Outcome.Rejected, s.submit(phone.hello()))
        assertEquals(PairingSession.Outcome.Rejected, s.submit(phone.config(JSONObject().put("type", "m3u-url").put("url", "ftp://x/y"))))
        assertEquals(1 + 2, s.failures)
    }

    @Test fun payloadValidation() {
        assertNull(PairingPayload.validate(JSONObject().put("type", "xtream").put("server", "x").put("username", "").put("password", "p")))
        assertNull(PairingPayload.validate(JSONObject().put("type", "other")))
        assertNull(PairingPayload.validate(JSONObject().put("type", "m3u-url").put("url", "http://x/" + "a".repeat(3000))))
        val clean = PairingPayload.validate(TestPhone.m3u().put("extra", "dropped").put("name", "  "))!!
        assertEquals("A minha lista", clean.getString("name"))
        assertFalse(clean.has("extra"))
    }

    @Test fun urlCarriesTheSecretOnlyInTheFragment() {
        val url = PairingSession.url("192.168.1.20", 50000, sid, secret)
        assertEquals("http://192.168.1.20:50000/p/$sid/#k=${PairingCrypto.b64url(secret)}", url)
        val (created, sec) = PairingSession.create(0)
        assertTrue(PairingSession.SESSION_ID.matches(created.id))
        assertEquals(32, sec.size)
    }

    @Test fun lanAddressSelection() {
        val c = PairingNetwork::Candidate
        assertEquals(PairingNetwork.Pick.Address("192.168.1.5"), PairingNetwork.pick(listOf(c("rmnet0", "10.1.2.3", true), c("tun0", "10.8.0.2", true), c("wlan0", "192.168.1.5", true))))
        assertEquals(PairingNetwork.Pick.Address("10.0.0.7"), PairingNetwork.pick(listOf(c("eth0", "10.0.0.7", true))))
        assertEquals(PairingNetwork.Pick.NoNetwork, PairingNetwork.pick(listOf(c("lo", "127.0.0.1", true), c("wlan0", "192.168.1.5", false))))
        assertEquals(PairingNetwork.Pick.NoIpv4, PairingNetwork.pick(listOf(c("wlan0", "", true))))
        assertEquals(PairingNetwork.Pick.NoIpv4, PairingNetwork.pick(listOf(c("wlan0", "169.254.3.3", true))))
        assertFalse(PairingNetwork.isPrivateIpv4("8.8.8.8"))
        assertTrue(PairingNetwork.isPrivateIpv4("172.20.1.1"))
    }
}
