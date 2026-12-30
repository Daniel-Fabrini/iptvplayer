package app.nexus.player

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Test

/** Settings → Player's measurements say how each stream was opened (device test on start times). */
class ZapEventTest {
    @Test fun formatOfTheAddressOpened() {
        assertEquals("ts", PlayerEvents.zapFormat("http://h/live/u/p/123.ts"))
        assertEquals("ts", PlayerEvents.zapFormat("http://h/live/u/p/123.TS?token=x"))
        assertEquals("hls", PlayerEvents.zapFormat("http://h/live/u/p/123.m3u8"))
        assertEquals("file", PlayerEvents.zapFormat("http://h/movie/u/p/9.mkv"))
    }

    @Test fun zapEventCarriesFormatAndCacheOnlyWhenValid() {
        val o = PlayerEvents.zap(900, start = false, seq = 1, format = "ts", cached = true)!!
        assertEquals("ts", o.getString("format"))
        assertEquals(true, o.getBoolean("cached"))
        val plain = PlayerEvents.zap(900, start = true, seq = 2, format = "rtmp")!!
        assertFalse(plain.has("format"))
        assertFalse(plain.has("cached"))
        assertNull(PlayerEvents.zap(-1, start = true, seq = 3))
    }
}
