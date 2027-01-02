package app.nexus.player

import android.content.Intent
import android.webkit.JavascriptInterface
import org.json.JSONObject

/**
 * JavaScript interface exposed as `window.NexusAndroid` (see apps/mobile/src/native/bridge.ts).
 * Only the bundled app can call it: MainActivity refuses to navigate to any other origin.
 * Kept deliberately small: version, play, setLocale, saveDocument (backups), programme reminders, online subtitles, official
 * football data (an allow-list of football-data.org requests; the key stays native), the Sports hub's two TV listings (two
 * allow-listed pages, fetched and trimmed natively) and the encrypted settings store. Every input is
 * size-limited and validated; malformed input returns false instead of throwing (except secureGet,
 * which fails closed on undecryptable values). Source downloads do not go through this interface:
 * see NativeHttp (streamed, same-origin fetch). Nothing here logs request contents.
 */
class NexusBridge(private val activity: MainActivity, private val secure: SecureStore = SecureStore(activity.applicationContext)) {
    @JavascriptInterface
    fun version(): String = BuildConfig.VERSION_NAME

    /**
     * Opens the native player. The request (channel list with short guides and player settings) is
     * handed over through PlayRequestStore, not the Intent, so large lists stay under the Binder limit.
     * Returns false when nothing in the request is playable natively (e.g. rtmp://, udp://) or the JSON
     * is invalid / too large, so the page can say so.
     */
    @JavascriptInterface
    fun play(request: String?): Boolean {
        if (request == null || request.length > PlayRequest.MAX_CHARS) return false
        if (LicenseRuntime.locked(activity)) return false // decided natively: the page cannot unlock playback
        val parsed = runCatching { PlayRequest.parse(request) }.getOrNull() ?: return false
        // The request's language is a fallback for shells where setLocale was never called.
        parsed.locale?.let { if (PlayerSettingsStore.locale(activity) == null) PlayerSettingsStore.setLocale(activity, it) }
        // The parsed request goes along: the player does not parse the same JSON again before it can start.
        val token = PlayRequestStore.put(activity.applicationContext, request, parsed)
        activity.runOnUiThread {
            // The Live TV preview hands its player over (same channel: no reload) or is released (PlayerActivity
            // releases a handed-off player it cannot use before loading): single-connection providers never see two.
            activity.preview.handOff()
            activity.startActivity(Intent(activity, PlayerActivity::class.java).putExtra(PlayerActivity.EXTRA_TOKEN, token))
        }
        return true
    }

    /** The app language ("pt-PT", "pt-BR" or "en") for native screens. False for any other tag. */
    @JavascriptInterface
    fun setLocale(tag: String?): Boolean = tag != null && tag.length <= MAX_TAG && PlayerSettingsStore.setLocale(activity, tag)

    /**
     * Encrypted settings (see SecureStore). Returns null when absent. A value that exists but cannot be
     * decrypted surfaces in JavaScript as an exception, so the page fails closed instead of treating
     * the setting as never set.
     */
    @JavascriptInterface
    fun secureGet(key: String?): String? = if (key != null && SecureStore.isAllowedKey(key)) secure.get(key) else null

    /** True only once the value is stored and verified by reading it back. */
    @JavascriptInterface
    fun secureSet(key: String?, value: String?): Boolean =
        key != null && value != null && SecureStore.isAllowedKey(key) && value.length <= MAX_VALUE && secure.set(key, value)

    /**
     * Saves a backup file where the user chooses (system picker). Only JSON, bounded size, a plain
     * file name. The result comes back through window.__nexusSaveResult(ok, error).
     */
    @JavascriptInterface
    fun saveDocument(name: String?, mime: String?, text: String?): Boolean {
        if (name == null || text == null || mime != "application/json") return false
        if (text.length > MAX_DOCUMENT || !FILE_NAME.matches(name)) return false
        return activity.saveDocument(name, text)
    }

    /**
     * Programme reminders: replaces every scheduled alarm with this JSON list (see ReminderLogic.parse).
     * False when the JSON is invalid or too large.
     */
    @JavascriptInterface
    fun remindersSchedule(json: String?): Boolean {
        if (json == null || json.length > ReminderLogic.MAX_CHARS) return false
        val alarms = runCatching { ReminderLogic.parse(json) }.getOrNull() ?: return false
        return runCatching { ReminderScheduler.replaceAll(activity, alarms) }.isSuccess
    }

    /** "granted", "denied" or "default" (Android 13+, not asked yet). */
    @JavascriptInterface
    fun notificationStatus(): String = ReminderScheduler.notificationStatus(activity)

    /** Asks for the notification permission (Android 13+). Result via window.__nexusNotifications(status). */
    @JavascriptInterface
    fun requestNotifications(): Boolean = activity.requestNotifications()

    /** True when exact alarms are allowed (always before Android 12). */
    @JavascriptInterface
    fun exactAlarms(): Boolean = ReminderScheduler.canScheduleExact(activity)

    /** Opens the system screen that allows exact alarms (Android 12+). False when there is none. */
    @JavascriptInterface
    fun openExactAlarmSettings(): Boolean = activity.openExactAlarmSettings()

    /**
     * Auto frame rate: true only when the display offers more than one refresh rate at its current
     * resolution (otherwise matching the video frame rate cannot change anything and the setting is hidden).
     */
    @JavascriptInterface
    fun autoFrameRateSupported(): Boolean = runCatching {
        @Suppress("DEPRECATION")
        val d = (if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.R) activity.display else activity.windowManager.defaultDisplay)
            ?: return@runCatching false
        val info = { m: android.view.Display.Mode -> DisplayModeInfo(m.modeId, m.physicalWidth, m.physicalHeight, m.refreshRate) }
        FrameRateLogic.supportsSwitching(d.supportedModes.map(info), info(d.mode))
    }.getOrDefault(false)

    /** "Only when seamless" needs Surface.setFrameRate (Android 11+); before that only "Always" can switch. */
    @JavascriptInterface
    fun autoFrameRateSeamless(): Boolean = android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.R

    /**
     * "Configurar através do telemóvel" (docs/qr-onboarding.md): starts the LAN pairing server and returns
     * JSON {sessionId, url, ip, port, expiresAt, ssidAvailable} or {error: "no-network"|"no-ipv4"|"port"}.
     * Events reach the page through window.__nexusPairing(json).
     */
    @JavascriptInterface
    fun pairingStart(): String = runCatching { activity.pairing.start() }.getOrDefault("{\"error\":\"other\"}")

    @JavascriptInterface
    fun pairingStop(): Boolean = activity.pairing.stop()

    /** The TV's verdict for the phone page: ok, or a result key (rejected, auth, network, empty, invalid, other). */
    @JavascriptInterface
    fun pairingResult(sessionId: String?, ok: Boolean, resultKey: String?): Boolean =
        sessionId != null && sessionId.length <= 64 && (resultKey?.length ?: 0) <= 32 && activity.pairing.result(sessionId, ok, resultKey)

    /** Live TV channel preview (PreviewPlayer) is available in this shell. */
    @JavascriptInterface
    fun previewSupported(): Boolean = true

    /** Starts (or replaces) the preview. JSON NativePreviewRequest; false when invalid or not http(s). */
    @JavascriptInterface
    fun previewStart(json: String?): Boolean {
        if (json == null || LicenseRuntime.locked(activity)) return false
        val req = runCatching { PreviewRequest.parse(json) }.getOrNull() ?: return false
        activity.runOnUiThread { activity.preview.start(req) }
        return true
    }

    /** Where the page's preview box is, in WebView pixels (CSS rect × devicePixelRatio); hidden when !visible. */
    @JavascriptInterface
    fun previewRect(x: Double, y: Double, w: Double, h: Double, visible: Boolean): Boolean {
        activity.runOnUiThread { activity.preview.setRect(x, y, w, h, visible) }
        return true
    }

    @JavascriptInterface
    fun previewMute(muted: Boolean): Boolean {
        activity.runOnUiThread { activity.preview.setMuted(muted) }
        return true
    }

    /**
     * The page is about to open the previewed channel full screen: the preview player is parked (still
     * playing) for PlayerActivity to adopt without reloading. Released if no player takes it.
     */
    @JavascriptInterface
    fun previewHandoff(): Boolean {
        activity.runOnUiThread { activity.preview.handOff() }
        return true
    }

    @JavascriptInterface
    fun previewStop(): Boolean {
        activity.runOnUiThread { activity.preview.stop() }
        return true
    }

    /**
     * Licence (docs/store/billing.md): JSON {channel, debug, status, daysLeft, periodDays, locked,
     * billing: {status, price?, pending}}. Changes are pushed through window.__nexusLicense(json).
     */
    @JavascriptInterface
    fun licenseInfo(): String = activity.licenseJson()

    /** Opens Play's purchase sheet for `nexus_lifetime`. False when billing is unavailable or not ready yet. */
    @JavascriptInterface
    fun billingBuy(): Boolean = runCatching { activity.billingBuy() }.getOrDefault(false)

    /** "Restaurar compra": asks Play again for owned purchases. The result arrives via window.__nexusLicense. */
    @JavascriptInterface
    fun billingRestore(): Boolean = runCatching { activity.billingRestore() }.getOrDefault(false)

    @JavascriptInterface
    fun secureRemove(key: String?): Boolean = key != null && SecureStore.isAllowedKey(key) && secure.remove(key)

    /**
     * Online subtitles (OpenSubtitles.com): true only when this build has the API key (BuildConfig, CI secret). The key
     * itself never crosses this interface: the page gets this flag, the results and the subtitle text.
     */
    /**
     * A channel or a film is about to be played (focus, a preview, a details page): the names of its servers are looked up
     * now (DNS only, StreamPrewarm), so the start does not wait for them. Never a connection to the stream address.
     */
    @JavascriptInterface
    fun prewarm(key: String?, url: String?): Boolean {
        if (url == null || url.length > MAX_PREWARM_URL || !PlayRequest.isAllowedUrl(url) || (key?.length ?: 0) > MAX_PREWARM_URL) return false
        activity.runOnUiThread { runCatching { StreamPrewarm.prewarm(activity, key, url) } }
        return true
    }

    @JavascriptInterface
    fun subtitlesAvailable(): Boolean = OpenSubtitles.available

    /**
     * Searches subtitles for the page (web player). JSON {id, params, languages} (validated like PlayItem.subtitleSearch).
     * Runs off this thread; the answer arrives through window.__nexusSubtitles({id, ok, results | error}). False when
     * the feature is off or the request is invalid.
     */
    @JavascriptInterface
    fun subtitlesSearch(json: String?): Boolean {
        if (json == null || json.length > MAX_SUBTITLE_REQUEST || !OpenSubtitles.available) return false
        val o = runCatching { JSONObject(json) }.getOrNull() ?: return false
        val id = o.optString("id", "").takeIf { SUBTITLE_ID.matches(it) } ?: return false
        val search = SubtitleSearch.parse(o) ?: return false
        val client = OpenSubtitles.client(activity)
        OpenSubtitles.background {
            val answer = when (val r = client.search(search)) {
                is SearchOutcome.Found -> OpenSubtitlesLogic.searchAnswer(id, OpenSubtitlesLogic.rank(r.results, search.languages))
                is SearchOutcome.Failed -> OpenSubtitlesLogic.failureAnswer(id, r.failure)
            }
            deliverSubtitles(answer)
        }
        return true
    }

    /**
     * Downloads one subtitle for the page. JSON {id, fileId, incognito?}: the cached copy is reused (the daily quota is
     * spent once per file); incognito keeps no copy. Answer {id, ok, file: {fileId, text, format}} or {id, ok:false, error}.
     */
    @JavascriptInterface
    fun subtitlesDownload(json: String?): Boolean {
        if (json == null || json.length > MAX_SUBTITLE_REQUEST || !OpenSubtitles.available) return false
        val o = runCatching { JSONObject(json) }.getOrNull() ?: return false
        val id = o.optString("id", "").takeIf { SUBTITLE_ID.matches(it) } ?: return false
        val fileId = o.optLong("fileId", 0L).takeIf { it > 0L } ?: return false
        val keep = if (o.optBoolean("incognito", false)) SubtitleKeep.NONE else SubtitleKeep.CACHE
        val client = OpenSubtitles.client(activity)
        OpenSubtitles.background {
            val answer = when (val r = client.download(fileId, keep)) {
                is DownloadOutcome.Saved -> runCatching { OpenSubtitlesLogic.fileAnswer(id, fileId, r.text(), r.format) }
                    .getOrElse { OpenSubtitlesLogic.failureAnswer(id, SubtitleFailure(SubtitleErrorKind.BAD_FILE)) }
                is DownloadOutcome.Failed -> OpenSubtitlesLogic.failureAnswer(id, r.failure)
            }
            deliverSubtitles(answer)
        }
        return true
    }

    /**
     * Official football data (football-data.org): true only when this build has the API key (BuildConfig, CI secret). The
     * key itself never crosses this interface: the page gets this flag and the answers.
     */
    @JavascriptInterface
    fun footballDataAvailable(): Boolean = FootballData.available

    /**
     * One football-data request for the Sports hub. JSON {id, path, query?}: an allow-listed path and its parameters
     * (FootballDataLogic.call); anything else is refused here. Runs off this thread; the answer arrives through
     * window.__nexusFootballData({id, ok, body | error, available?, reset?}). False when the feature is off or the request
     * is invalid.
     */
    @JavascriptInterface
    fun footballDataRequest(json: String?): Boolean {
        if (json == null || json.length > FootballDataLogic.MAX_REQUEST_CHARS || !FootballData.available) return false
        val (id, call) = FootballDataLogic.parseRequest(json) ?: return false
        val client = FootballData.client()
        FootballData.background {
            val answer = runCatching { client.fetch(id, call) }.getOrElse { FootballDataLogic.failure(id, "server") }
            val script = "window.__nexusFootballData && window.__nexusFootballData(${JSONObject.quote(answer.toString())})"
            activity.runOnUiThread { if (!activity.isDestroyed) activity.evaluateScript(script) }
        }
        return true
    }

    /** The TV listings (Trivela, Onde Dá?: which channels show a football game) can be asked for in this shell. */
    @JavascriptInterface
    fun listingsAvailable(): Boolean = true

    /**
     * One listing page for the Sports hub. JSON {id, source}: "trivela" or "ondeda" only (ListingsLogic.SOURCES — the page
     * never hands over a URL); at most one request per source every 10 minutes, whatever the page asks. Runs off this
     * thread; the trimmed page arrives through window.__nexusListings({id, source, ok, body | error, status?}). False when
     * the request is invalid.
     */
    @JavascriptInterface
    fun listingsRequest(json: String?): Boolean {
        val (id, source) = ListingsLogic.parseRequest(json) ?: return false
        val client = Listings.client()
        Listings.background {
            val answer = runCatching { client.fetch(id, source) }.getOrElse { ListingsLogic.failure(id, source, "network") }
            val script = "window.__nexusListings && window.__nexusListings(${JSONObject.quote(answer.toString())})"
            activity.runOnUiThread { if (!activity.isDestroyed) activity.evaluateScript(script) }
        }
        return true
    }

    /**
     * Opens a listing's page in the browser (its attribution's button): only the allow-listed pages, by source id. False
     * when the id is unknown or no app can open a web page (many TVs have no browser: the page then shows the address).
     */
    @JavascriptInterface
    fun openListingSource(source: String?): Boolean {
        val url = ListingsLogic.urlOf(source) ?: return false
        if (!ListingsLogic.isAllowedUrl(url)) return false
        val intent = Intent(Intent.ACTION_VIEW, android.net.Uri.parse(url)).addCategory(Intent.CATEGORY_BROWSABLE)
        return runCatching { activity.startActivity(intent) }.isSuccess
    }

    private fun deliverSubtitles(answer: JSONObject) {
        val script = "window.__nexusSubtitles && window.__nexusSubtitles(${JSONObject.quote(answer.toString())})"
        activity.runOnUiThread { if (!activity.isDestroyed) activity.evaluateScript(script) }
    }

    private companion object {
        const val MAX_VALUE = 256 * 1024
        const val MAX_TAG = 16
        const val MAX_DOCUMENT = 50 * 1024 * 1024
        val FILE_NAME = Regex("^[A-Za-z0-9._-]{1,80}\\.json$")
        const val MAX_SUBTITLE_REQUEST = 8 * 1024
        const val MAX_PREWARM_URL = 4096
        val SUBTITLE_ID = Regex("^[A-Za-z0-9_-]{1,40}$")
    }
}
