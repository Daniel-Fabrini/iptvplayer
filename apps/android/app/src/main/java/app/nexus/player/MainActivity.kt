package app.nexus.player

import android.Manifest
import android.annotation.SuppressLint
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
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
import androidx.core.content.ContextCompat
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
    private var fileCallback: ValueCallback<Array<Uri>>? = null
    private val pickFile = registerForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        fileCallback?.onReceiveValue(uri?.let { arrayOf(it) })
        fileCallback = null
    }

    /** The page finished loading at least once: navigation can go through location.hash instead of a reload. */
    private var pageLoaded = false

    /** The user was sent to the system notification settings; report the outcome when they come back. */
    private var notificationReportPending = false

    /** Android 13+ notification permission prompt (requestNotifications); the result goes to the page. */
    private val askNotifications = registerForActivityResult(ActivityResultContracts.RequestPermission()) {
        MatchdayStore.setNotificationsAsked(this)
        reportNotifications()
    }

    /**
     * Called by NexusBridge.requestNotifications. Android 13+: the system prompt while it can still be shown
     * (never asked, or the user may be asked again); otherwise, and below 13, the app's notification
     * settings. The status arrives as window.__nexusNotifications(status).
     */
    fun requestNotifications() = runOnUiThread {
        if (MatchdayNotifier.notificationStatus(this) == "granted") { reportNotifications(); return@runOnUiThread }
        val canPrompt = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED &&
            (!MatchdayStore.notificationsAsked(this) || shouldShowRequestPermissionRationale(Manifest.permission.POST_NOTIFICATIONS))
        if (canPrompt) {
            if (runCatching { askNotifications.launch(Manifest.permission.POST_NOTIFICATIONS) }.isSuccess) return@runOnUiThread
        }
        val settings = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, packageName)
        } else {
            Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", packageName, null))
        }
        if (runCatching { startActivity(settings) }.isSuccess) notificationReportPending = true else reportNotifications()
    }

    /** Called by NexusBridge.openExactAlarmSettings (Android 12+ only). */
    fun openExactAlarmSettings(): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return false
        runOnUiThread {
            runCatching { startActivity(Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, Uri.fromParts("package", packageName, null))) }
        }
        return true
    }

    private fun reportNotifications() {
        if (!::web.isInitialized) return
        val status = MatchdayNotifier.notificationStatus(this)
        web.evaluateJavascript("window.__nexusNotifications && window.__nexusNotifications(${org.json.JSONObject.quote(status)})", null)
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
                        return NativeHttp.proxy(request.url.getQueryParameter("url"))
                    }
                    if (request.url.host == APP_HOST && request.url.path == NativeHttp.SPORTS_PATH && request.method == "GET") {
                        return NativeHttp.proxySports(request.url.getQueryParameter("url"), bridge.sportsToken())
                    }
                    return loader.shouldInterceptRequest(request.url)
                }

                // The page is ready: hand over what the native player left (progress, settings).
                override fun onPageFinished(view: WebView, url: String) {
                    super.onPageFinished(view, url)
                    pageLoaded = true
                    deliverPlayerEvents()
                    deliverMatchdayEvents()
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
        WindowInsetsControllerCompat(window, root).apply { isAppearanceLightStatusBars = false; isAppearanceLightNavigationBars = false }
        // Android TV: key events from the remote must reach the page from the first press.
        web.isFocusable = true
        web.isFocusableInTouchMode = true
        web.requestFocus()

        if (savedInstanceState != null) {
            web.restoreState(savedInstanceState)
        } else {
            // Opened from a Matchday notification: start directly on the match.
            val match = matchIdFrom(intent)
            web.loadUrl(if (match != null) "$START_URL#/matchday/$match" else START_URL)
        }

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
        deliverPlayerEvents()
        deliverMatchdayEvents()
        // A notice posted while the app is open reaches the inbox at once.
        MatchdayStore.listener = Runnable { runOnUiThread { deliverMatchdayEvents() } }
        if (notificationReportPending) { notificationReportPending = false; reportNotifications() }
    }

    override fun onPause() {
        MatchdayStore.listener = null
        super.onPause()
    }

    /** Notification tap while the activity exists (singleTop): move the page to the match. */
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        val match = matchIdFrom(intent) ?: return
        val hash = "#/matchday/$match"
        if (pageLoaded) web.evaluateJavascript("location.hash=${org.json.JSONObject.quote(hash)}", null) else web.loadUrl(START_URL + hash)
    }

    /** The validated match id of a notification tap, consumed so a recreation does not navigate again. */
    private fun matchIdFrom(intent: Intent?): String? {
        if (intent?.action != ACTION_OPEN_MATCH) return null
        val id = intent.getStringExtra(EXTRA_MATCH_ID)
        intent.removeExtra(EXTRA_MATCH_ID)
        return id?.takeIf { MatchdayLogic.isValidMatchId(it) }
    }

    /** Matchday notices → window.__nexusMatchday (in-app inbox); kept for later when the page does not take them yet. */
    private fun deliverMatchdayEvents() {
        if (!::web.isInitialized) return
        for (event in MatchdayStore.takeEvents(this)) {
            web.evaluateJavascript(MatchdayLogic.script(event)) { result -> if (result != "true") MatchdayStore.queueEvent(this, event) }
        }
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

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        web.saveState(outState)
    }

    override fun onDestroy() {
        web.destroy()
        super.onDestroy()
    }

    companion object {
        const val APP_HOST = "appassets.androidplatform.net"
        const val START_URL = "https://$APP_HOST/assets/www/index.html"
        const val ACTION_OPEN_MATCH = "app.nexus.player.action.OPEN_MATCH"
        const val EXTRA_MATCH_ID = "matchId"
    }
}
