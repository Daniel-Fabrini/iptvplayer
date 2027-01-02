package app.nexus.player

import android.Manifest
import android.annotation.SuppressLint
import android.content.Intent
import android.os.Build
import android.provider.Settings
import android.net.Uri
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import androidx.activity.result.contract.ActivityResultContracts
import android.os.Bundle
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebResourceResponse
import android.webkit.WebView
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AppCompatActivity
import android.widget.FrameLayout
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.webkit.WebViewAssetLoader
import androidx.webkit.WebViewClientCompat

/**
 * Shell activity. Hosts the approved NEXUS interface (the React build bundled under assets/www)
 * in a WebView served from https://appassets.androidplatform.net via WebViewAssetLoader — no
 * file:// access, no remote code. Playback is native (PlayerActivity, Media3); playlist, guide and
 * Xtream requests go through native HTTP (NexusBridge) so provider CORS policies do not apply.
 */
class MainActivity : AppCompatActivity() {
    private lateinit var web: WebView
    private lateinit var bridge: NexusBridge
    /** Live TV channel preview over the WebView (PreviewPlayer); created with the WebView. */
    lateinit var preview: PreviewPlayer
        private set
    /** "Configurar através do telemóvel": LAN server, only while the pairing screen is open. */
    val pairing = PairingHost(this)
    /** Release channel (BuildConfig.NEXUS_CHANNEL) and Play Billing; billing only runs in the production channel. */
    val channel = LicenseRuntime.channel
    @Volatile private var syncing = false
    val billing by lazy { BillingManager(this) { licenseChanged() } }

    /** JSON for NexusBridge.licenseInfo() (see LicenseLogic.json). Safe from any thread. */
    fun licenseJson(): String {
        val snap = if (channel == ReleaseChannel.PRODUCTION) billing.snapshot else BillingSnapshot()
        // Decided natively (LicenseRuntime); the page only displays it.
        val state = LicenseRuntime.state(this, snap.purchased)
        return LicenseLogic.json(channel, BuildConfig.DEBUG, state, snap)
    }

    /**
     * Off the main thread: the trial server's first-seen time (a reinstall picks up the original one) and clock.
     * On a fresh install the page shows "A verificar licença…" until this answers or the wait ends.
     */
    private fun syncTrial() {
        if (syncing) return
        syncing = true
        Thread({
            val reply = runCatching { TrialSync.sync(applicationContext, channel) }.getOrNull()
            val at = android.os.SystemClock.elapsedRealtime()
            runOnUiThread {
                syncing = false
                if (reply != null) LicenseRuntime.applyServer(this, reply, at)
                licenseChanged()
            }
        }, "nexus-trial").start()
        // Ends the fresh-install wait on time when the server is slow or unreachable.
        val wait = LicenseRuntime.waitRemainingMs(this)
        if (wait > 0) android.os.Handler(android.os.Looper.getMainLooper()).postDelayed({ if (!isDestroyed) licenseChanged() }, wait + 50)
    }

    /** Pushes the licence to the page (window.__nexusLicense). UI thread. */
    private fun licenseChanged() {
        if (::web.isInitialized) web.evaluateJavascript("window.__nexusLicense && window.__nexusLicense(${org.json.JSONObject.quote(licenseJson())})", null)
    }

    /** NexusBridge.billingBuy: false outside the production channel or while the product is not loaded. */
    fun billingBuy(): Boolean = channel == ReleaseChannel.PRODUCTION && billing.buy(this)

    /** NexusBridge.billingRestore: asks Play again for owned purchases. */
    fun billingRestore(): Boolean {
        if (channel != ReleaseChannel.PRODUCTION) return false
        runOnUiThread { billing.restore() }
        return true
    }

    private var fileCallback: ValueCallback<Array<Uri>>? = null
    private val pickFile = registerForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        fileCallback?.onReceiveValue(uri?.let { arrayOf(it) })
        fileCallback = null
    }

    /** Backup file waiting for the user to pick where to save it (Storage Access Framework). */
    private var pendingSave: String? = null
    private val saveFile = registerForActivityResult(ActivityResultContracts.CreateDocument("application/json")) { uri ->
        val text = pendingSave
        pendingSave = null
        if (uri == null || text == null) { reportSave(false, "cancelled"); return@registerForActivityResult }
        Thread {
            val ok = runCatching {
                contentResolver.openOutputStream(uri, "wt")?.use { it.write(text.toByteArray(Charsets.UTF_8)) } ?: error("no stream")
            }.isSuccess
            runOnUiThread { reportSave(ok, if (ok) "" else "write failed") }
        }.start()
    }

    /** Android 13+ notification permission, asked only when the user creates their first reminder. */
    private val notificationPermission = registerForActivityResult(ActivityResultContracts.RequestPermission()) { _ ->
        ReminderScheduler.setNotificationsAsked(this)
        reportNotifications()
    }

    /** Called by NexusBridge.requestNotifications. Before Android 13 there is nothing to ask: reports the status. */
    fun requestNotifications(): Boolean {
        runOnUiThread {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && ReminderScheduler.notificationStatus(this) == "default") {
                runCatching { notificationPermission.launch(Manifest.permission.POST_NOTIFICATIONS) }.onFailure { reportNotifications() }
            } else {
                reportNotifications()
            }
        }
        return true
    }

    private fun reportNotifications() {
        if (!::web.isInitialized) return
        val status = ReminderScheduler.notificationStatus(this)
        web.evaluateJavascript("window.__nexusNotifications && window.__nexusNotifications(${org.json.JSONObject.quote(status)})", null)
    }

    /** Called by NexusBridge.openExactAlarmSettings (Android 12+). */
    fun openExactAlarmSettings(): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return false
        runOnUiThread {
            runCatching {
                startActivity(Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, Uri.parse("package:$packageName")))
            }
        }
        return true
    }

    /** In-app route from a reminder notification, validated (the extra is untrusted input). */
    private fun routeOf(intent: Intent?): String? = intent?.getStringExtra(EXTRA_ROUTE)?.takeIf { ReminderLogic.isAllowedRoute(it) }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        val route = routeOf(intent) ?: return
        if (::web.isInitialized) web.evaluateJavascript("location.hash = ${org.json.JSONObject.quote(route)}", null)
    }

    /** Called by NexusBridge.saveDocument: opens the system "save as" picker. False while another save is pending. */
    fun saveDocument(name: String, text: String): Boolean {
        if (pendingSave != null) return false
        pendingSave = text
        runOnUiThread {
            runCatching { saveFile.launch(name) }.onFailure { pendingSave = null; reportSave(false, "no file picker") }
        }
        return true
    }

    private fun reportSave(ok: Boolean, error: String) {
        if (!::web.isInitialized) return
        web.evaluateJavascript("window.__nexusSaveResult && window.__nexusSaveResult($ok, ${org.json.JSONObject.quote(error)})", null)
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        NativeHttp.init(cacheDir)
        LicenseRuntime.init(this)
        syncTrial()
        val loader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        web = WebView(this).apply {
            setBackgroundColor(getColor(R.color.obsidian))
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true // IndexedDB / localStorage for sources and library
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            settings.mediaPlaybackRequiresUserGesture = false
            settings.setSupportMultipleWindows(false)
            // Provider logos and posters are often http:// while the app is served over https.
            // Compatibility mode loads such passive content (images) and still blocks active
            // mixed content (scripts, iframes, fetch/XHR).
            settings.mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
            // <input type="file"> (M3U import) needs a native picker inside a WebView.
            webChromeClient = object : WebChromeClient() {
                override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
                    fileCallback?.onReceiveValue(null)
                    fileCallback = callback
                    return runCatching { pickFile.launch(arrayOf("*/*")) }.isSuccess.also { if (!it) { callback.onReceiveValue(null); fileCallback = null } }
                }
            }
            webViewClient = object : WebViewClientCompat() {
                override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
                    // Runs on a WebView background thread, so blocking network I/O is fine here.
                    if (request.url.host == APP_HOST && request.url.path == NativeHttp.PATH && request.method == "GET") {
                        val target = request.url.getQueryParameter("url")
                        return if (ImageCacheLogic.isImageRequest(request.url.getQueryParameter("img"), request.requestHeaders["Accept"]))
                            NativeHttp.image(target) else NativeHttp.proxy(target)
                    }
                    return loader.shouldInterceptRequest(request.url)
                }

                // The page is ready: hand over what the native player left (progress, settings).
                override fun onPageFinished(view: WebView, url: String) {
                    super.onPageFinished(view, url)
                    deliverPlayerEvents()
                }

                // Only the bundled app may load in this WebView.
                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean =
                    request.url.host != APP_HOST
            }
        }
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)
        bridge = NexusBridge(this)
        web.addJavascriptInterface(bridge, "NexusAndroid")
        // Android 15+ draws apps edge to edge (targetSdk 35): keep the page clear of the status bar,
        // navigation bar, display cutout and keyboard by padding a container (WebView ignores padding).
        WindowCompat.setDecorFitsSystemWindows(window, false)
        val root = FrameLayout(this).apply { setBackgroundColor(getColor(R.color.obsidian)); addView(web) }
        ViewCompat.setOnApplyWindowInsetsListener(root) { v, insets ->
            val safe = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime())
            v.setPadding(safe.left, safe.top, safe.right, safe.bottom)
            WindowInsetsCompat.CONSUMED
        }
        setContentView(root)
        preview = PreviewPlayer(this, root, web)
        WindowInsetsControllerCompat(window, root).apply { isAppearanceLightStatusBars = false; isAppearanceLightNavigationBars = false }
        // Android TV: key events from the remote must reach the page from the first press.
        web.isFocusable = true
        web.isFocusableInTouchMode = true
        web.requestFocus()

        val route = routeOf(intent)
        if (savedInstanceState != null) web.restoreState(savedInstanceState) else web.loadUrl(if (route != null) "$START_URL#$route" else START_URL)

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                // An open sheet (filters, channel details…) closes first; then history; then exit.
                web.evaluateJavascript("(window.__nexusBack ? window.__nexusBack() : false)") { handled ->
                    if (handled != "true") { if (web.canGoBack()) web.goBack() else finish() }
                }
            }
        })
    }

    override fun onResume() {
        super.onResume()
        if (::preview.isInitialized) preview.resume()
        deliverPlayerEvents()
        // Days left may have changed, and a pending purchase may have completed while away.
        if (channel == ReleaseChannel.PRODUCTION) billing.restore() else licenseChanged()
        // Not confirmed by the trial server yet (installed offline): ask again; once online the server date wins.
        if (LicenseRuntime.needsSync(this)) syncTrial()
        // The exact-alarm permission may have changed in system settings: schedule again with the right kind.
        runCatching { ReminderScheduler.rescheduleStored(this) }
    }

    /**
     * Native player → web app: VOD progress for "Continue watching" (window.__nexusProgress) and settings the
     * viewer changed in the player (window.__nexusPlayerPref). An event the page could not take yet (still
     * loading) is queued again for the next resume / page load.
     */
    private fun deliverPlayerEvents() {
        if (!::web.isInitialized) return
        for (event in PlayerSettingsStore.takeEvents(this)) {
            val script = PlayerEvents.script(event) ?: continue
            web.evaluateJavascript(script) { result -> if (result != "true") PlayerSettingsStore.queueEvent(this, event) }
        }
    }

    /** Runs a script in the page (used by PairingHost to deliver events). UI thread only. */
    fun evaluateScript(script: String) {
        if (::web.isInitialized) web.evaluateJavascript(script, null)
    }

    override fun onPause() {
        // The preview never plays in the background or under the full-screen player (one connection per provider).
        if (::preview.isInitialized) preview.pause()
        super.onPause()
    }

    override fun onStop() {
        // The pairing server only runs while the TV shows the pairing screen in the foreground.
        pairing.stopForBackground()
        // A preview player handed off for the full-screen player was taken by now (its onStart runs before this);
        // one nobody took (no player opened) never outlives the foreground.
        PreviewHandoff.clear()
        super.onStop()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        web.saveState(outState)
    }

    override fun onDestroy() {
        pairing.stop()
        if (channel == ReleaseChannel.PRODUCTION) billing.end()
        if (::preview.isInitialized) preview.stop()
        web.destroy()
        super.onDestroy()
    }

    companion object {
        const val APP_HOST = "appassets.androidplatform.net"
        const val START_URL = "https://$APP_HOST/assets/www/index.html"
        const val EXTRA_ROUTE = "app.nexus.player.ROUTE"
    }
}
