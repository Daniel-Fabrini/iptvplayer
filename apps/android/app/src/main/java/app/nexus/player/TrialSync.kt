package app.nexus.player

import android.annotation.SuppressLint
import android.content.Context
import android.provider.Settings
import java.net.HttpURLConnection
import java.net.URL

/**
 * Asks the trial worker (services/trial-worker, BuildConfig.NEXUS_TRIAL_URL) when this device was first seen,
 * so reinstalling does not restart the trial. Sends only an anonymous SHA-256 of ANDROID_ID. Blocking: call
 * from a background thread. Returns the merged first launch (already stored), or null when nothing changed
 * (feature off, offline, or any failure; retried on the next start).
 */
object TrialSync {
    private const val TIMEOUT_MS = 5_000
    private const val MAX_RESPONSE = 4_096

    @SuppressLint("HardwareIds") // Hashed with an app-specific salt; used only to keep the free-trial start.
    private fun androidId(context: Context): String? =
        runCatching { Settings.Secure.getString(context.contentResolver, Settings.Secure.ANDROID_ID) }.getOrNull()?.takeIf { it.isNotBlank() }

    fun sync(context: Context, channel: ReleaseChannel, local: Long): Long? {
        val endpoint = LicenseLogic.trialEndpoint(BuildConfig.NEXUS_TRIAL_URL) ?: return null
        val id = androidId(context) ?: return null
        val body = LicenseLogic.trialRequestJson(LicenseLogic.trialDeviceId(id, context.packageName), channel)
        val server = runCatching { post(endpoint, body) }.getOrNull() ?: return null
        val merged = LicenseLogic.mergeFirstLaunch(local, LicenseLogic.parseFirstSeen(server))
        if (merged == local) return null
        LicenseStore.setFirstLaunch(context, merged)
        return merged
    }

    private fun post(endpoint: String, body: String): String? {
        val conn = URL(endpoint).openConnection() as HttpURLConnection
        try {
            conn.requestMethod = "POST"
            conn.connectTimeout = TIMEOUT_MS
            conn.readTimeout = TIMEOUT_MS
            conn.doOutput = true
            conn.useCaches = false
            conn.setRequestProperty("Content-Type", "application/json")
            conn.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
            if (conn.responseCode != HttpURLConnection.HTTP_OK) return null
            val bytes = conn.inputStream.use { input -> input.readNBytesCompat(MAX_RESPONSE) }
            return String(bytes, Charsets.UTF_8)
        } finally {
            conn.disconnect()
        }
    }

    private fun java.io.InputStream.readNBytesCompat(max: Int): ByteArray {
        val out = java.io.ByteArrayOutputStream()
        val buf = ByteArray(1024)
        while (out.size() < max) {
            val n = read(buf, 0, minOf(buf.size, max - out.size()))
            if (n < 0) break
            out.write(buf, 0, n)
        }
        return out.toByteArray()
    }
}
