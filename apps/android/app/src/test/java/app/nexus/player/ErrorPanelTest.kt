package app.nexus.player

import org.junit.Assert.assertEquals
import org.junit.Test

class ErrorPanelTest {
    @Test fun connectionFailureWithDeviceOnlineBlamesTheProvider() {
        assertEquals(ErrorPanel(ErrorSource.PROVIDER, ErrorMessage.PROVIDER_UNREACHABLE), errorPanel(PlaybackCause.NETWORK, deviceOffline = false))
        assertEquals(ErrorPanel(ErrorSource.PROVIDER, ErrorMessage.SLOW_START), errorPanel(PlaybackCause.SLOW_START, deviceOffline = false))
    }

    @Test fun connectionFailureWithDeviceOfflineBlamesTheDeviceInternet() {
        assertEquals(ErrorPanel(ErrorSource.NETWORK, ErrorMessage.DEVICE_OFFLINE), errorPanel(PlaybackCause.NETWORK, deviceOffline = true))
        assertEquals(ErrorPanel(ErrorSource.NETWORK, ErrorMessage.DEVICE_OFFLINE), errorPanel(PlaybackCause.SLOW_START, deviceOffline = true))
    }

    @Test fun httpAndCodecFailuresKeepTheirOwner() {
        assertEquals(ErrorPanel(ErrorSource.PROVIDER, ErrorMessage.ACCESS_DENIED), errorPanel(classifyPlaybackError(MediaErrorCodes.IO_BAD_HTTP_STATUS, 403), false))
        assertEquals(ErrorPanel(ErrorSource.PROVIDER, ErrorMessage.NOT_FOUND), errorPanel(classifyPlaybackError(MediaErrorCodes.IO_BAD_HTTP_STATUS, 404), true))
        assertEquals(ErrorPanel(ErrorSource.PROVIDER, ErrorMessage.SERVER), errorPanel(classifyPlaybackError(MediaErrorCodes.IO_BAD_HTTP_STATUS, 502), false))
        assertEquals(ErrorPanel(ErrorSource.PLAYER, ErrorMessage.UNSUPPORTED), errorPanel(classifyPlaybackError(MediaErrorCodes.DECODING_FORMAT_UNSUPPORTED, null), false))
        assertEquals(ErrorPanel(ErrorSource.PLAYER, ErrorMessage.DECODER), errorPanel(PlaybackCause.DECODER, true))
    }
}
