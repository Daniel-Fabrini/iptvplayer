package app.nexus.player

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SecureStoreTest {
    @Test
    fun onlyNamespacedSettingKeysAreAccepted() {
        assertTrue(SecureStore.isAllowedKey("nexus.parental.pin.v1"))
        assertTrue(SecureStore.isAllowedKey("nexus.parental.locked-channels.v1"))
        assertFalse(SecureStore.isAllowedKey("parental.pin"))
        assertFalse(SecureStore.isAllowedKey("nexus."))
        assertFalse(SecureStore.isAllowedKey("nexus.../../shared_prefs"))
        assertFalse(SecureStore.isAllowedKey("nexus.a b"))
        assertFalse(SecureStore.isAllowedKey("nexus." + "x".repeat(200)))
    }
}
