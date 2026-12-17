package app.nexus.player

import org.junit.Assert.*
import org.junit.Test

class ImageCacheLogicTest {
    @Test fun keyIsSha1Hex() {
        assertEquals("a9993e364706816aba3e25717850c26c9cd0d89d", ImageCacheLogic.key("abc"))
        assertNotEquals(ImageCacheLogic.key("http://a/x.png"), ImageCacheLogic.key("https://a/x.png"))
    }

    @Test fun freshness() {
        val now = 10L * ImageCacheLogic.MAX_AGE_MS
        assertTrue(ImageCacheLogic.isFresh(now - 1000, now))
        assertFalse(ImageCacheLogic.isFresh(now - ImageCacheLogic.MAX_AGE_MS - 1, now))
    }

    @Test fun evictsOldestUntilUnderBudget() {
        val e = listOf(ImageCacheLogic.Entry("new", 40, 300), ImageCacheLogic.Entry("old", 40, 100), ImageCacheLogic.Entry("mid", 40, 200))
        assertEquals(listOf("old"), ImageCacheLogic.toEvict(e, 80).map { it.name })
        assertEquals(listOf("old", "mid"), ImageCacheLogic.toEvict(e, 50).map { it.name })
        assertTrue(ImageCacheLogic.toEvict(e, 200).isEmpty())
    }

    @Test fun imageRequestDetection() {
        assertTrue(ImageCacheLogic.isImageRequest("1", null))
        assertTrue(ImageCacheLogic.isImageRequest(null, "image/webp,image/*"))
        assertFalse(ImageCacheLogic.isImageRequest(null, "*/*"))
        assertFalse(ImageCacheLogic.isImageRequest(null, null))
    }

    @Test fun contentType() {
        val png = byteArrayOf(0x89.toByte(), 0x50, 0x4E, 0x47, 0, 0)
        assertEquals("image/jpeg", ImageCacheLogic.imageType("image/JPEG; q=1", ByteArray(0)))
        assertEquals("image/png", ImageCacheLogic.imageType("application/octet-stream", png))
        assertEquals("image/svg+xml", ImageCacheLogic.imageType("text/plain", "<svg xmlns='x'/>".toByteArray()))
        assertNull(ImageCacheLogic.imageType("text/html", "<html>".toByteArray()))
    }
}
