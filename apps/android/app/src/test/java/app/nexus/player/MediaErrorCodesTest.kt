package app.nexus.player

import androidx.media3.common.PlaybackException
import org.junit.Assert.assertEquals
import org.junit.Test

/** The pure classifier uses its own copies of Media3's error codes; they must match Media3 1.8. */
class MediaErrorCodesTest {
    @Test fun matchMedia3() {
        assertEquals(PlaybackException.ERROR_CODE_UNSPECIFIED, MediaErrorCodes.UNSPECIFIED)
        assertEquals(PlaybackException.ERROR_CODE_REMOTE_ERROR, MediaErrorCodes.REMOTE_ERROR)
        assertEquals(PlaybackException.ERROR_CODE_BEHIND_LIVE_WINDOW, MediaErrorCodes.BEHIND_LIVE_WINDOW)
        assertEquals(PlaybackException.ERROR_CODE_TIMEOUT, MediaErrorCodes.TIMEOUT)
        assertEquals(PlaybackException.ERROR_CODE_IO_UNSPECIFIED, MediaErrorCodes.IO_UNSPECIFIED)
        assertEquals(PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_FAILED, MediaErrorCodes.IO_NETWORK_CONNECTION_FAILED)
        assertEquals(PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_TIMEOUT, MediaErrorCodes.IO_NETWORK_CONNECTION_TIMEOUT)
        assertEquals(PlaybackException.ERROR_CODE_IO_INVALID_HTTP_CONTENT_TYPE, MediaErrorCodes.IO_INVALID_HTTP_CONTENT_TYPE)
        assertEquals(PlaybackException.ERROR_CODE_IO_BAD_HTTP_STATUS, MediaErrorCodes.IO_BAD_HTTP_STATUS)
        assertEquals(PlaybackException.ERROR_CODE_IO_FILE_NOT_FOUND, MediaErrorCodes.IO_FILE_NOT_FOUND)
        assertEquals(PlaybackException.ERROR_CODE_IO_CLEARTEXT_NOT_PERMITTED, MediaErrorCodes.IO_CLEARTEXT_NOT_PERMITTED)
        assertEquals(PlaybackException.ERROR_CODE_IO_READ_POSITION_OUT_OF_RANGE, MediaErrorCodes.IO_READ_POSITION_OUT_OF_RANGE)
        assertEquals(PlaybackException.ERROR_CODE_PARSING_CONTAINER_MALFORMED, MediaErrorCodes.PARSING_CONTAINER_MALFORMED)
        assertEquals(PlaybackException.ERROR_CODE_PARSING_MANIFEST_MALFORMED, MediaErrorCodes.PARSING_MANIFEST_MALFORMED)
        assertEquals(PlaybackException.ERROR_CODE_PARSING_CONTAINER_UNSUPPORTED, MediaErrorCodes.PARSING_CONTAINER_UNSUPPORTED)
        assertEquals(PlaybackException.ERROR_CODE_PARSING_MANIFEST_UNSUPPORTED, MediaErrorCodes.PARSING_MANIFEST_UNSUPPORTED)
        assertEquals(PlaybackException.ERROR_CODE_DECODER_INIT_FAILED, MediaErrorCodes.DECODER_INIT_FAILED)
        assertEquals(PlaybackException.ERROR_CODE_DECODER_QUERY_FAILED, MediaErrorCodes.DECODER_QUERY_FAILED)
        assertEquals(PlaybackException.ERROR_CODE_DECODING_FAILED, MediaErrorCodes.DECODING_FAILED)
        assertEquals(PlaybackException.ERROR_CODE_DECODING_FORMAT_EXCEEDS_CAPABILITIES, MediaErrorCodes.DECODING_FORMAT_EXCEEDS_CAPABILITIES)
        assertEquals(PlaybackException.ERROR_CODE_DECODING_FORMAT_UNSUPPORTED, MediaErrorCodes.DECODING_FORMAT_UNSUPPORTED)
        assertEquals(PlaybackException.ERROR_CODE_DECODING_RESOURCES_RECLAIMED, MediaErrorCodes.DECODING_RESOURCES_RECLAIMED)
        assertEquals(PlaybackException.ERROR_CODE_AUDIO_TRACK_INIT_FAILED, MediaErrorCodes.AUDIO_TRACK_INIT_FAILED)
        assertEquals(PlaybackException.ERROR_CODE_AUDIO_TRACK_WRITE_FAILED, MediaErrorCodes.AUDIO_TRACK_WRITE_FAILED)
        assertEquals(PlaybackException.ERROR_CODE_DRM_UNSPECIFIED, MediaErrorCodes.DRM_FIRST)
    }
}
